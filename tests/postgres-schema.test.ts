import { describe, expect, it } from "vitest";
import {
  createPostgresCandidate,
  postgresDefaultSql,
} from "../src/api/db/postgres-schema";
import { defaultSeeds } from "../src/api/db/default-data";
import { introspectPostgres } from "../src/api/db/postgres-model";

describe("PostgreSQL schema", () => {
  it("creates editable enums before users even when definitions follow tables", async () => {
    const db = await createPostgresCandidate(
      `-- CREATE TYPE role AS ENUM ('ignored');
    CREATE TABLE notes (id text primary key default gen_random_uuid()::text);
    CREATE TYPE role AS ENUM ('reader', 'editor');
    CREATE TYPE tenant AS ENUM ('one');`,
      {
        users: [{ id: "alice", name: "Alice", role: "reader", tenantId: "one" }],
      },
    );
    try {
      const result = await db.query<{ role: string }>("SELECT role FROM users");
      expect(result.rows).toEqual([{ role: "reader" }]);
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

  it("supplies default enums for older schemas and rejects invalid seed labels", async () => {
    const db = await createPostgresCandidate(
      "CREATE TABLE teams (code text primary key);",
      {
        users: [
          {
            id: "alice",
            name: "Alice",
            role: "projectAdmin",
            tenantId: "tenant-1",
          },
        ],
      },
    );
    await db.close();
    await expect(
      createPostgresCandidate("CREATE TABLE teams (code text primary key);", {
        users: [
          { id: "alice", name: "Alice", role: "unknown", tenantId: "tenant-1" },
        ],
      }),
    ).rejects.toThrow();
  }, 30000);

  it("accepts a schema-qualified enum without a final semicolon", async () => {
    const db = await createPostgresCandidate(
      "CREATE TYPE public.role AS ENUM ('reader')",
      {
        users: [
          { id: "alice", name: "Alice", role: "reader", tenantId: "tenant-1" },
        ],
      },
    );
    await db.close();
  });

  it("extracts enum labels containing quoted delimiters", async () => {
    const db = await createPostgresCandidate(
      "CREATE TYPE role AS ENUM ($tag$reader's ) value$tag$, E'editor\\'s');",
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
    const { findScenario } = await import("../src/scenarios");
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
    const scenario = findScenario("abac")!;
    await sessions.use("enum-test", scenario, async () => undefined);
    const before = values.get("enum-test/postgres-v1/abac");
    await expect(
      sessions.apply(
        "enum-test",
        scenario,
        "CREATE TYPE role AS ENUM ('viewer', );",
        { users: defaultSeeds.users },
      ),
    ).rejects.toThrow();
    expect(values.get("enum-test/postgres-v1/abac")).toEqual(before);
  }, 30000);

  it("stores committed sessions independently and leaves the previous snapshot on failure", async () => {
    const { PostgresSessions } = await import("../src/api/db/postgres-sessions");
    const { findScenario } = await import("../src/scenarios");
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
    const scenario = findScenario("abac")!;
    await sessions.use("s", scenario, async (db, commit) => {
      await db.query(`UPDATE users SET name = 'Saved' WHERE id = 'alice'`);
      commit();
    });
    fail = true;
    await expect(
      sessions.use("s", scenario, async (db, commit) => {
        await db.query(`UPDATE users SET name = 'Unsaved' WHERE id = 'alice'`);
        commit();
      }),
    ).rejects.toThrow("storage unavailable");
    fail = false;
    const restarted = new PostgresSessions(snapshots);
    const name = await restarted.use(
      "s",
      scenario,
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
    const { findScenario } = await import("../src/scenarios");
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
    const scenario = findScenario("abac")!;
    values.set("test/v3/abac", new Uint8Array([1, 2, 3]));
    const initial = await sessions.use(
      "test",
      scenario,
      async db =>
        (
          await db.query<{ name: string }>(
            "SELECT name FROM users WHERE id = 'alice'",
          )
        ).rows[0].name,
    );
    expect(initial).toBe("Alice Morgan");
    const snapshot = values.get("test/postgres-v1/abac");
    await expect(
      sessions.apply(
        "test",
        scenario,
        "CREATE TABLE bad (id TEXT PRIMARY KEY);",
        {
          users: defaultSeeds.users,
        },
      ),
    ).rejects.toThrow("UUID-generating default");
    await expect(
      sessions.apply("test", scenario, "CREATE TYPE role AS ENUM ('viewer', );", {
        users: defaultSeeds.users,
      }),
    ).rejects.toThrow();
    expect(values.get("test/postgres-v1/abac")).toEqual(snapshot);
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
