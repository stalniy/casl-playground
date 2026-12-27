import type { PostgresSessions } from "../src/api/infrastructure/db/postgres-sessions";
import { resultValue } from "./result-value";
import { describe, expect, it } from "vitest";
import {
  createPostgresDb,
  postgresDefaultSql,
} from "../src/api/infrastructure/db/postgres-schema";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import { findEntitySchema } from "../src/api/infrastructure/repositories/entity-schema-repository";

describe("PostgreSQL schema", () => {
  it("supports explicit enum conversion after foreign keys and user inserts", async () => {
    const db = resultValue(await createPostgresDb(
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
    ));
    try {
      const result = await db.query<{ role: string }>("SELECT role FROM users ORDER BY id");
      expect(result.rows).toEqual([{ role: "reader" }, { role: "editor" }]);
      const model = resultValue(await findEntitySchema(db));
      expect(
        model.getEntityTypes().find(entity => entity.table === "notes")?.foreignKeys,
      ).toEqual(expect.arrayContaining([
        expect.objectContaining({ columns: ["userId"], target: "users" }),
      ]));
      expect(
        model.getEntityTypes().find(entity => entity.table === "users")?.columns
          .find(column => column.name === "role")?.enumValues,
      ).toEqual(["reader", "editor"]);
    }
    finally {
      await db.close();
    }
  });

  it("introspects the seeded PostgreSQL schema and enum labels", async () => {
    const db = resultValue(await createPostgresDb(postgresDefaultSql, defaultSeeds));
    try {
      const model = resultValue(await findEntitySchema(db));
      expect(
        model.getEntityTypes()
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "role")?.enumValues,
      ).toEqual(["viewer", "projectAdmin", "workspaceAdmin"]);
      expect(
        model.getEntityTypes()
          .find(entity => entity.table === "project_memberships")
          ?.columns.find(column => column.name === "role")?.enumValues,
      ).toEqual(["viewer", "projectAdmin", "workspaceAdmin"]);
      expect(
        model.getEntityTypes()
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "tenantId")?.enumValues,
      ).toEqual(["tenant-1", "tenant-2"]);
      expect(model.getEntityTypes().find(entity => entity.table === "project_memberships")?.columns
        .find(column => column.name === "tenantId")?.enumValues)
        .toEqual(["tenant-1", "tenant-2"]);
      expect((await db.query(`
        SELECT m.* FROM project_memberships m JOIN projects p ON p.id = m."projectId"
        WHERE m."tenantId" IS DISTINCT FROM p."tenantId"
      `)).rows).toHaveLength(0);
      await expect(db.query("INSERT INTO project_memberships DEFAULT VALUES"))
        .rejects.toThrow("null value in column \"tenantId\"");
      expect(
        model.getEntityTypes().find(entity => entity.table === "project_memberships")
          ?.foreignKeys,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ columns: ["projectId", "tenantId"], target: "projects" }),
        ]),
      );
    }
    finally {
      await db.close();
    }
  });

  it("applies and generates seeds with text user fields when enum conversion is omitted", async () => {
    const { PostgresSessions } = await import("../src/api/infrastructure/db/postgres-sessions");
    await using fixture = setup(new PostgresSessions());
    const { sessions } = fixture;
    const sql = "CREATE TABLE teams (code text primary key);";
    const model = resultValue(await sessions.apply("text-users", sql, {
      users: [{ id: "alice", name: "Alice", role: "custom", tenantId: "anywhere" }],
    }, false));
    for (const field of ["role", "tenantId"]) {
      expect(model.getEntityTypes().find(entity => entity.table === "users")?.columns
        .find(column => column.name === field)).toMatchObject({ type: "text" });
    }
    const { generateModelSeeds } = await import("../src/api/application/model");
    const seeds = resultValue(await generateModelSeeds(sql));
    expect(seeds.users).toEqual(defaultSeeds.users.map(({ id, role, tenantId }) => ({
      id,
      name: expect.any(String),
      role,
      tenantId,
    })));
  }, 30000);

  it("returns generated seeds for editing and validates them when applied", async () => {
    const { PostgresSessions } = await import("../src/api/infrastructure/db/postgres-sessions");
    await using fixture = setup(new PostgresSessions());
    const { sessions } = fixture;
    const sql = `CREATE TABLE scores (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      score INTEGER NOT NULL CHECK (score < 0)
    );`;
    const { generateModelSeeds } = await import("../src/api/application/model");
    const seeds = resultValue(await generateModelSeeds(sql));
    expect(seeds.scores.length).toBeGreaterThan(0);
    await expect(sessions.apply("generated", sql, seeds, false))
      .resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("check constraint") } });
    for (const row of seeds.scores) row.score = -1;
    const model = resultValue(await sessions.apply("generated", sql, seeds, false));
    expect(model.getEntityTypes().some(entity => entity.table === "scores")).toBe(true);
  });

  it("does not convert user fields just because enums are defined", async () => {
    const db = resultValue(await createPostgresDb(
      "CREATE TYPE role AS ENUM ('reader'); CREATE TYPE tenant AS ENUM ('one');",
      { users: [{ id: "alice", name: "Alice", role: "custom", tenantId: "anywhere" }] },
    ));
    try {
      const model = resultValue(await findEntitySchema(db));
      for (const field of ["role", "tenantId"]) {
        expect(model.getEntityTypes().find(entity => entity.table === "users")?.columns
          .find(column => column.name === field)).toMatchObject({ type: "text" });
      }
    }
    finally {
      await db.close();
    }
  });

  it("rejects seed labels excluded by explicit enum conversion", async () => {
    await expect(createPostgresDb(postgresDefaultSql, {
      users: [{ id: "alice", name: "Alice", role: "unknown", tenantId: "tenant-1" }],
    })).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("invalid input value for enum role") } });
  });

  it("accepts a schema-qualified enum without a final semicolon", async () => {
    const db = resultValue(await createPostgresDb(
      `CREATE TYPE public.role AS ENUM ('reader');
      ALTER TABLE users ALTER COLUMN role TYPE public.role USING role::public.role`,
      {
        users: [
          { id: "alice", name: "Alice", role: "reader", tenantId: "tenant-1" },
        ],
      },
    ));
    await db.close();
  });

  it("accepts enum labels containing quoted delimiters", async () => {
    const db = resultValue(await createPostgresDb(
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
    ));
    try {
      const model = resultValue(await findEntitySchema(db));
      expect(
        model.getEntityTypes()
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "role")?.enumValues,
      ).toEqual(["reader's ) value", "editor's"]);
    }
    finally {
      await db.close();
    }
  });

  it("keeps the active schema when an enum definition is invalid", async () => {
    const { PostgresSessions } = await import("../src/api/infrastructure/db/postgres-sessions");
    await using fixture = setup(new PostgresSessions());
    const { sessions } = fixture;
    await sessions.run("enum-test", async () => undefined);
    const before = resultValue(await sessions.run("enum-test", tx => findEntitySchema(tx)));
    await expect(
      sessions.apply(
        "enum-test",
        "CREATE TYPE role AS ENUM ('viewer', );",
        { users: defaultSeeds.users },
      ),
    ).resolves.toMatchObject({ ok: false });
    expect((resultValue(await sessions.run("enum-test", tx => findEntitySchema(tx)))).toJSON()).toEqual(before.toJSON());
  }, 30000);

  it("rejects invalid ID defaults without replacing data", async () => {
    const { PostgresSessions } = await import("../src/api/infrastructure/db/postgres-sessions");
    await using fixture = setup(new PostgresSessions());
    const { sessions } = fixture;
    const initial = await sessions.run(
      "test",
      async db =>
        (
          await db.query<{ name: string }>(
            "SELECT name FROM users WHERE id = 'alice'",
          )
        ).rows[0].name,
    );
    expect(initial).toBe("Alice Morgan");
    const snapshot = resultValue(await sessions.run("test", tx => findEntitySchema(tx)));
    await expect(
      sessions.apply(
        "test",
        "CREATE TABLE bad (id TEXT PRIMARY KEY);",
        {
          users: defaultSeeds.users,
        },
      ),
    ).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("UUID-generating default") } });
    await expect(
      sessions.apply("test", "CREATE TYPE role AS ENUM ('viewer', );", {
        users: defaultSeeds.users,
      }),
    ).resolves.toMatchObject({ ok: false });
    expect((resultValue(await sessions.run("test", tx => findEntitySchema(tx)))).toJSON()).toEqual(snapshot.toJSON());
  }, 30000);

  it("introspects composite foreign key mappings", async () => {
    const sql = `CREATE TABLE groups (id text primary key default gen_random_uuid()::text);
CREATE TABLE labels (category text, code text, primary key(category, code));
CREATE TABLE group_labels (group_id text references groups(id), category text, code text,
  primary key(group_id, category, code), foreign key(category, code) references labels(category, code));`;
    const db = resultValue(await createPostgresDb(sql, {
      users: defaultSeeds.users,
      groups: [{ id: "named" }],
      labels: [{ category: "kind", code: "one" }],
      group_labels: [{ group_id: "named", category: "kind", code: "one" }],
    }));
    try {
      const model = resultValue(await findEntitySchema(db));
      expect(
        model.getEntityTypes().find(entity => entity.table === "group_labels")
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

function setup(sessions: PostgresSessions) {
  return {
    sessions,
    async [Symbol.asyncDispose]() { await sessions.close(); },
  };
}
