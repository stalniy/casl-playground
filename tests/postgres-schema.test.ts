import { describe, expect, it } from "vitest";
import {
  createPostgresCandidate,
  postgresDefaultSql,
} from "../src/api/db/postgres-schema";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
import { introspectPostgres } from "../src/api/db/postgres-model";

describe("PostgreSQL schema", () => {
  it("supports explicit enum conversion after foreign keys and user inserts", async () => {
    const db = await createPostgresCandidate(
      `-- CREATE TYPE role AS ENUM ('ignored');
    CREATE TABLE notes (
      id text primary key default gen_random_uuid()::text,
      "userId" text references users(id)
    );
    INSERT INTO users (id, name, role, "tenantId") VALUES ('bob', 'Bob', 'editor', 'one');
    CREATE TYPE role AS ENUM ('reader', 'editor');
    CREATE TYPE tenant AS ENUM ('one');
    ALTER TABLE users
      ALTER COLUMN role TYPE role USING role::role,
      ALTER COLUMN "tenantId" TYPE tenant USING "tenantId"::tenant;`,
      {
        users: [{ id: "alice", name: "Alice", role: "reader", tenantId: "one" }],
      },
    );
    try {
      const result = await db.query<{ role: string }>("SELECT role FROM users ORDER BY id");
      expect(result.rows).toEqual([{ role: "reader" }, { role: "editor" }]);
      const model = await introspectPostgres(db);
      expect(
        model.entities.find(entity => entity.table === "notes")?.foreignKeys,
      ).toEqual(expect.arrayContaining([
        expect.objectContaining({ columns: ["userId"], target: "users" }),
      ]));
      expect(
        model.entities.find(entity => entity.table === "users")?.columns
          .find(column => column.name === "role")?.enumValues,
      ).toEqual(["reader", "editor"]);
    }
    finally {
      await db.close();
    }
  });

  it("introspects the seeded PostgreSQL schema and enum labels", async () => {
    const db = await createPostgresCandidate(postgresDefaultSql, defaultSeeds);
    try {
      const model = await introspectPostgres(db);
      expect(
        model.entities
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "role")?.enumValues,
      ).toEqual(["viewer", "projectAdmin", "workspaceAdmin"]);
      expect(
        model.entities
          .find(entity => entity.table === "project_memberships")
          ?.columns.find(column => column.name === "role")?.enumValues,
      ).toEqual(["viewer", "projectAdmin", "workspaceAdmin"]);
      expect(
        model.entities
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "tenantId")?.enumValues,
      ).toEqual(["tenant-1", "tenant-2"]);
      for (const table of ["project_memberships", "workspace_memberships"]) {
        expect(model.entities.find(entity => entity.table === table)?.columns
          .find(column => column.name === "tenantId")?.enumValues)
          .toEqual(["tenant-1", "tenant-2"]);
        const parent = table === "project_memberships" ? "projects" : "workspaces";
        const parentKey = table === "project_memberships" ? "projectId" : "workspaceId";
        expect((await db.query(`
          SELECT m.* FROM ${table} m JOIN ${parent} p ON p.id = m."${parentKey}"
          WHERE m."tenantId" IS DISTINCT FROM p."tenantId"
        `)).rows).toHaveLength(0);
        await expect(db.query(`INSERT INTO ${table} DEFAULT VALUES`))
          .rejects.toThrow("null value in column \"tenantId\"");
      }
      expect(
        model.entities.find(entity => entity.table === "project_memberships")
          ?.foreignKeys,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ columns: ["projectId"], target: "projects" }),
        ]),
      );
    }
    finally {
      await db.close();
    }
  });

  it("applies and generates seeds with text user fields when enum conversion is omitted", async () => {
    const { PostgresSessions } = await import("../src/api/db/postgres-sessions");
    const sessions = new PostgresSessions({
      read: async () => undefined,
      revision: async () => undefined,
      write: async () => "unused",
      clear: async () => {},
    });
    const sql = "CREATE TABLE teams (code text primary key);";
    const model = await sessions.apply("text-users", sql, {
      users: [{ id: "alice", name: "Alice", role: "custom", tenantId: "anywhere" }],
    }, false);
    for (const field of ["role", "tenantId"]) {
      expect(model.entities.find(entity => entity.table === "users")?.columns
        .find(column => column.name === field)).toMatchObject({ type: "text" });
    }
    const seeds = await sessions.generate(sql);
    expect(seeds.users).toEqual(defaultSeeds.users.map(({ id, role, tenantId }) => ({
      id,
      name: expect.any(String),
      role,
      tenantId,
    })));
  }, 30000);

  it("returns generated seeds for editing and validates them when applied", async () => {
    const { PostgresSessions } = await import("../src/api/db/postgres-sessions");
    const sessions = new PostgresSessions({
      read: async () => undefined,
      revision: async () => undefined,
      write: async () => "unused",
      clear: async () => {},
    });
    const sql = `CREATE TABLE scores (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      score INTEGER NOT NULL CHECK (score < 0)
    );`;
    const seeds = await sessions.generate(sql);
    expect(seeds.scores.length).toBeGreaterThan(0);
    await expect(sessions.apply("generated", sql, seeds, false))
      .rejects.toThrow("check constraint");
    for (const row of seeds.scores) row.score = -1;
    const model = await sessions.apply("generated", sql, seeds, false);
    expect(model.entities.some(entity => entity.table === "scores")).toBe(true);
  });

  it("does not convert user fields just because enums are defined", async () => {
    const db = await createPostgresCandidate(
      "CREATE TYPE role AS ENUM ('reader'); CREATE TYPE tenant AS ENUM ('one');",
      { users: [{ id: "alice", name: "Alice", role: "custom", tenantId: "anywhere" }] },
    );
    try {
      const model = await introspectPostgres(db);
      for (const field of ["role", "tenantId"]) {
        expect(model.entities.find(entity => entity.table === "users")?.columns
          .find(column => column.name === field)).toMatchObject({ type: "text" });
      }
    }
    finally {
      await db.close();
    }
  });

  it("rejects seed labels excluded by explicit enum conversion", async () => {
    await expect(createPostgresCandidate(postgresDefaultSql, {
      users: [{ id: "alice", name: "Alice", role: "unknown", tenantId: "tenant-1" }],
    })).rejects.toThrow("invalid input value for enum role");
  });

  it("accepts a schema-qualified enum without a final semicolon", async () => {
    const db = await createPostgresCandidate(
      `CREATE TYPE public.role AS ENUM ('reader');
      ALTER TABLE users ALTER COLUMN role TYPE public.role USING role::public.role`,
      {
        users: [
          { id: "alice", name: "Alice", role: "reader", tenantId: "tenant-1" },
        ],
      },
    );
    await db.close();
  });

  it("accepts enum labels containing quoted delimiters", async () => {
    const db = await createPostgresCandidate(
      `CREATE TYPE role AS ENUM ($tag$reader's ) value$tag$, E'editor\\'s');
      ALTER TABLE users ALTER COLUMN role TYPE role USING role::role;`,
      {
        users: [
          {
            id: "alice",
            name: "Alice",
            role: "reader's ) value",
            tenantId: "tenant-1",
          },
        ],
      },
    );
    try {
      const model = await introspectPostgres(db);
      expect(
        model.entities
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "role")?.enumValues,
      ).toEqual(["reader's ) value", "editor's"]);
    }
    finally {
      await db.close();
    }
  });

  it("keeps the active schema when an enum definition is invalid", async () => {
    const { PostgresSessions } = await import("../src/api/db/postgres-sessions");
    const values = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    const sessions = new PostgresSessions({
      read: async key => values.get(key),
      revision: async (key: string) => revisions.get(key),
      write: async (key, value) => {
        values.set(key, value);
        const revision = crypto.randomUUID();
        revisions.set(key, revision);
        return revision;
      },
      clear: async () => {
        values.clear();
        revisions.clear();
      },
    });
    await sessions.use("enum-test", async () => undefined);
    const before = values.get("enum-test/postgres-v2");
    await expect(
      sessions.apply(
        "enum-test",
        "CREATE TYPE role AS ENUM ('viewer', );",
        { users: defaultSeeds.users },
      ),
    ).rejects.toThrow();
    expect(values.get("enum-test/postgres-v2")).toEqual(before);
  }, 30000);

  it("stores committed sessions independently and leaves the previous snapshot on failure", async () => {
    const { PostgresSessions } = await import("../src/api/db/postgres-sessions");
    const data = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    let fail = false;
    const snapshots = {
      read: async (key: string) => data.get(key),
      revision: async (key: string) => revisions.get(key),
      write: async (key: string, value: Uint8Array) => {
        if (fail) throw new Error("storage unavailable");
        data.set(key, value);
        const revision = crypto.randomUUID();
        revisions.set(key, revision);
        return revision;
      },
      clear: async () => {
        data.clear();
        revisions.clear();
      },
    };
    const sessions = new PostgresSessions(snapshots);
    await sessions.use("s", async (db, commit) => {
      await db.query(`UPDATE users SET name = 'Saved' WHERE id = 'alice'`);
      commit();
    });
    fail = true;
    await expect(
      sessions.use("s", async (db, commit) => {
        await db.query(`UPDATE users SET name = 'Unsaved' WHERE id = 'alice'`);
        commit();
      }),
    ).rejects.toThrow("storage unavailable");
    fail = false;
    const restarted = new PostgresSessions(snapshots);
    const name = await restarted.use(
      "s",
      async db =>
        (
          await db.query<{ name: string }>(
            `SELECT name FROM users WHERE id = 'alice'`,
          )
        ).rows[0].name,
    );
    expect(name).toBe("Saved");
  });

  it("rejects invalid ID defaults without replacing data", async () => {
    const { PostgresSessions } = await import("../src/api/db/postgres-sessions");
    const values = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    const sessions = new PostgresSessions({
      read: async key => values.get(key),
      revision: async (key: string) => revisions.get(key),
      write: async (key, value) => {
        values.set(key, value);
        const revision = crypto.randomUUID();
        revisions.set(key, revision);
        return revision;
      },
      clear: async () => {
        values.clear();
        revisions.clear();
      },
    });
    values.set("test/v3/abac", new Uint8Array([1, 2, 3]));
    const initial = await sessions.use(
      "test",
      async db =>
        (
          await db.query<{ name: string }>(
            "SELECT name FROM users WHERE id = 'alice'",
          )
        ).rows[0].name,
    );
    expect(initial).toBe("Alice Morgan");
    const snapshot = values.get("test/postgres-v2");
    await expect(
      sessions.apply(
        "test",
        "CREATE TABLE bad (id TEXT PRIMARY KEY);",
        {
          users: defaultSeeds.users,
        },
      ),
    ).rejects.toThrow("UUID-generating default");
    await expect(
      sessions.apply("test", "CREATE TYPE role AS ENUM ('viewer', );", {
        users: defaultSeeds.users,
      }),
    ).rejects.toThrow();
    expect(values.get("test/postgres-v2")).toEqual(snapshot);
  }, 30000);

  it("introspects composite foreign key mappings", async () => {
    const sql = `CREATE TABLE groups (id text primary key default gen_random_uuid()::text);
CREATE TABLE labels (category text, code text, primary key(category, code));
CREATE TABLE group_labels (group_id text references groups(id), category text, code text,
  primary key(group_id, category, code), foreign key(category, code) references labels(category, code));`;
    const db = await createPostgresCandidate(sql, {
      users: defaultSeeds.users,
      groups: [{ id: "named" }],
      labels: [{ category: "kind", code: "one" }],
      group_labels: [{ group_id: "named", category: "kind", code: "one" }],
    });
    try {
      const model = await introspectPostgres(db);
      expect(
        model.entities.find(entity => entity.table === "group_labels")
          ?.foreignKeys,
      ).toEqual(expect.arrayContaining([
        expect.objectContaining({
          columns: ["category", "code"],
          target: "labels",
          targetColumns: ["category", "code"],
        }),
      ]));
    }
    finally {
      await db.close();
    }
  });
});
