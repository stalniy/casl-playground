import { EntitySchemaService } from "../src/api/app/services/EntitySchemaService.ts";
import { success } from "../src/api/domain/result.ts";
import { SessionStore } from "../src/api/infra/SessionStore.ts";
import type { SessionStoreValues } from "../src/api/app/SessionStoreValues.ts";
import type { SessionService } from "../src/api/app/services/SessionService.ts";
import { resultValue } from "./result-value.ts";
import { describe, expect, it } from "vitest";
import { createEntitySchemaService } from "./entity-schema-service.ts";
import { createPostgresDb, openTestDatabase } from "./postgres-db.ts";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema.ts";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds.ts";
import { EntitySchemaRepository } from "../src/api/infra/repositories/EntitySchemaRepository.ts";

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
      const entitySchema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      expect(
        entitySchema.listEntityTypeMetadata().find(entity => entity.table === "notes")?.foreignKeys,
      ).toEqual(expect.arrayContaining([
        expect.objectContaining({ columns: ["userId"], target: "users" }),
      ]));
      expect(
        entitySchema.listEntityTypeMetadata().find(entity => entity.table === "users")?.columns
          .find(column => column.name === "role")?.type,
      ).toEqual({ kind: "enum", values: ["reader", "editor"] });
    }
    finally {
      await db.close();
    }
  });

  it("introspects the seeded PostgreSQL schema and enum labels", async () => {
    const db = resultValue(await createPostgresDb(DEFAULT_SCHEMA_SQL, defaultSeeds));
    try {
      const entitySchema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      expect(
        entitySchema.listEntityTypeMetadata()
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "role")?.type,
      ).toEqual({ kind: "enum", values: ["viewer", "projectAdmin", "workspaceAdmin"] });
      expect(
        entitySchema.listEntityTypeMetadata()
          .find(entity => entity.table === "project_memberships")
          ?.columns.find(column => column.name === "role")?.type,
      ).toEqual({ kind: "enum", values: ["viewer", "projectAdmin", "workspaceAdmin"] });
      expect(
        entitySchema.listEntityTypeMetadata()
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "tenantId")?.type,
      ).toEqual({ kind: "enum", values: ["tenant-1", "tenant-2"] });
      expect(entitySchema.listEntityTypeMetadata().find(entity => entity.table === "project_memberships")?.columns
        .find(column => column.name === "tenantId")?.type)
        .toEqual({ kind: "enum", values: ["tenant-1", "tenant-2"] });
      expect((await db.query(`
        SELECT m.* FROM project_memberships m JOIN projects p ON p.id = m."projectId"
        WHERE m."tenantId" IS DISTINCT FROM p."tenantId"
      `)).rows).toHaveLength(0);
      await expect(db.query("INSERT INTO project_memberships DEFAULT VALUES"))
        .rejects.toThrow("null value in column \"tenantId\"");
      expect(
        entitySchema.listEntityTypeMetadata().find(entity => entity.table === "project_memberships")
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
    await using db = await openTestDatabase();
    const service = new EntitySchemaService(db, new SessionStore<SessionStoreValues>({
      abilityFactories: 32,
      entitySchemas: 1,
    }));
    const sql = "CREATE TABLE teams (code text primary key);";
    const entitySchema = resultValue(await service.validateSchema(sql, {
      users: [{ id: "alice", name: "Alice", role: "custom", tenantId: "anywhere" }],
    }));
    for (const field of ["role", "tenantId"]) {
      expect(entitySchema.listEntityTypeMetadata().find(entity => entity.table === "users")?.columns
        .find(column => column.name === field)).toMatchObject({ type: { kind: "text" } });
    }
    const seeds = resultValue(await service.generateSeeds(sql));
    expect(seeds.users).toEqual(defaultSeeds.users.map(({ id, role, tenantId }) => ({
      id,
      name: expect.any(String),
      role,
      tenantId,
    })));
  }, 30000);

  it("returns generated seeds for editing and validates them when applied", async () => {
    await using db = await openTestDatabase();
    const service = new EntitySchemaService(db, new SessionStore<SessionStoreValues>({
      abilityFactories: 32,
      entitySchemas: 1,
    }));
    const sql = `CREATE TABLE scores (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      score INTEGER NOT NULL CHECK (score < 0)
    );`;
    const seeds = resultValue(await service.generateSeeds(sql));
    expect(seeds.scores.length).toBeGreaterThan(0);
    await expect(service.validateSchema(sql, seeds))
      .resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("check constraint") } });
    for (const row of seeds.scores) row.score = -1;
    const entitySchema = resultValue(await service.validateSchema(sql, seeds));
    expect(entitySchema.listEntityTypeMetadata().some(entity => entity.table === "scores")).toBe(true);
  });

  it("generates and applies workspace seeds with featured projects", async () => {
    await using db = await openTestDatabase();
    const service = createEntitySchemaService(db);
    const sql = `
      CREATE TABLE workspaces (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), featured_project_id uuid);
      CREATE TABLE projects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES workspaces(id)
      );
      ALTER TABLE workspaces ADD FOREIGN KEY (featured_project_id) REFERENCES projects(id);
    `;
    const seeds = resultValue(await service.generateSeeds(sql));
    expect(seeds.workspaces.length).toBeGreaterThan(0);
    for (const workspace of seeds.workspaces) {
      expect(seeds.projects).toContainEqual(expect.objectContaining({
        id: workspace.featured_project_id,
      }));
    }

    resultValue(await service.applySchema(sql, seeds));
    expect((await db.query(`
      SELECT w.id FROM workspaces w JOIN projects p
        ON p.id = w.featured_project_id
    `)).rows).toHaveLength(seeds.workspaces.length);
    expect((await db.query(`
      SELECT p.id FROM projects p JOIN workspaces w ON w.id = p.workspace_id
    `)).rows).toHaveLength(seeds.projects.length);

    delete seeds.workspaces[0].featured_project_id;
    resultValue(await service.applySchema(sql, seeds));
    expect((await db.query("SELECT id FROM workspaces WHERE featured_project_id IS NULL")).rows)
      .toEqual([{ id: seeds.workspaces[0].id }]);
  });

  it("applies required cyclic references and rejects a dangling seed without replacing data", async () => {
    await using db = await openTestDatabase();
    const service = createEntitySchemaService(db);
    const sql = `
      CREATE TABLE teams (id uuid PRIMARY KEY, leader_id uuid NOT NULL);
      CREATE TABLE leaders (id uuid PRIMARY KEY, team_id uuid NOT NULL REFERENCES teams(id));
      ALTER TABLE teams ADD FOREIGN KEY (leader_id) REFERENCES leaders(id);
    `;
    const seeds = resultValue(await service.generateSeeds(sql));
    expect(seeds.teams.length).toBeGreaterThan(0);
    resultValue(await service.applySchema(sql, seeds));
    const links = `
      SELECT t.id, t.leader_id FROM teams t JOIN leaders l ON l.id = t.leader_id
      ORDER BY t.id
    `;
    const applied = (await db.query(links)).rows;
    expect(applied).toHaveLength(seeds.teams.length);
    expect(applied).toEqual(expect.arrayContaining(seeds.teams));
    expect((await db.query(`
      SELECT l.id FROM leaders l JOIN teams t ON t.id = l.team_id
    `)).rows).toHaveLength(seeds.leaders.length);

    seeds.teams[0].leader_id = "00000000-0000-0000-0000-000000000000";
    await expect(service.applySchema(sql, seeds)).resolves.toMatchObject({
      ok: false,
      error: {
        code: "seed_rejected",
        details: { table: "teams", sqlState: "23503" },
        message: expect.stringContaining("foreign key constraint"),
      },
    });
    expect((await db.query(links)).rows).toEqual(applied);
  });

  it("copies composite keys through a three-table cycle of shared primary keys", async () => {
    await using db = await openTestDatabase();
    const service = createEntitySchemaService(db);
    const sql = `
      CREATE TABLE locations (region text, code uuid, PRIMARY KEY (region, code));
      CREATE TABLE venues (
        region text, code uuid, PRIMARY KEY (region, code), FOREIGN KEY (region, code) REFERENCES locations
      );
      CREATE TABLE halls (
        region text, code uuid, PRIMARY KEY (region, code), FOREIGN KEY (region, code) REFERENCES venues
      );
      ALTER TABLE locations ADD FOREIGN KEY (region, code) REFERENCES halls;
    `;
    const seeds = resultValue(await service.generateSeeds(sql));
    expect(seeds.locations.length).toBeGreaterThan(0);
    expect(seeds.locations).toEqual(seeds.venues);
    expect(seeds.locations).toEqual(seeds.halls);
    resultValue(await service.applySchema(sql, seeds));
    expect((await db.query(`
      SELECT code FROM locations JOIN venues USING (region, code) JOIN halls USING (region, code)
    `)).rows).toHaveLength(seeds.locations.length);
  });

  it("does not convert user fields just because enums are defined", async () => {
    const db = resultValue(await createPostgresDb(
      "CREATE TYPE role AS ENUM ('reader'); CREATE TYPE tenant AS ENUM ('one');",
      { users: [{ id: "alice", name: "Alice", role: "custom", tenantId: "anywhere" }] },
    ));
    try {
      const entitySchema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      for (const field of ["role", "tenantId"]) {
        expect(entitySchema.listEntityTypeMetadata().find(entity => entity.table === "users")?.columns
          .find(column => column.name === field)).toMatchObject({ type: { kind: "text" } });
      }
    }
    finally {
      await db.close();
    }
  });

  it("rejects seed labels excluded by explicit enum conversion", async () => {
    await expect(createPostgresDb(DEFAULT_SCHEMA_SQL, {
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
      const entitySchema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      expect(
        entitySchema.listEntityTypeMetadata()
          .find(entity => entity.table === "users")
          ?.columns.find(column => column.name === "role")?.type,
      ).toEqual({ kind: "enum", values: ["reader's ) value", "editor's"] });
    }
    finally {
      await db.close();
    }
  });

  it("keeps the active schema when an enum definition is invalid", async () => {
    const { SessionService } = await import("../src/api/app/services/SessionService.ts");
    await using fixture = setup(new SessionService(openTestDatabase));
    const { sessions } = fixture;
    const before = resultValue(await sessions.use("enum-test", ({ db }) =>
      db.getRepository("EntitySchema").findEntitySchema()));
    await expect(
      sessions.use("enum-test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema("CREATE TYPE role AS ENUM ('viewer', );", {
          users: defaultSeeds.users,
        })),
    ).resolves.toMatchObject({ ok: false });
    const after = resultValue(await sessions.use("enum-test", ({ db }) =>
      db.getRepository("EntitySchema").findEntitySchema()));
    expect(after.toJSON()).toEqual(before.toJSON());
  }, 30000);

  it("rejects invalid schemas without replacing data", async () => {
    const { SessionService } = await import("../src/api/app/services/SessionService.ts");
    await using fixture = setup(new SessionService(openTestDatabase));
    const { sessions } = fixture;
    const initial = resultValue(await sessions.use("test", async ({ db }) =>
      success(await db.query<{ name: string }>("SELECT name FROM users WHERE id = 'alice'"))));
    expect(initial.rows[0].name).toBe("Alice Morgan");
    const snapshot = resultValue(await sessions.use("test", ({ db }) =>
      db.getRepository("EntitySchema").findEntitySchema()));
    await expect(
      sessions.use("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema("CREATE TABLE bad (id TEXT);", {
          users: defaultSeeds.users,
        })),
    ).resolves.toMatchObject({ ok: false, error: { code: "primary_key_required" } });
    await expect(
      sessions.use("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema("CREATE TYPE role AS ENUM ('viewer', );", {
          users: defaultSeeds.users,
        })),
    ).resolves.toMatchObject({ ok: false });
    const after = resultValue(await sessions.use("test", ({ db }) =>
      db.getRepository("EntitySchema").findEntitySchema()));
    expect(after.toJSON()).toEqual(snapshot.toJSON());
  }, 30000);

  it("does not evaluate primary key defaults on apply or load", async () => {
    await using db = await openTestDatabase();
    const service = createEntitySchemaService(db);
    const sql = `
      CREATE SEQUENCE note_key_calls;
      CREATE FUNCTION next_note_key() RETURNS text LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM nextval('note_key_calls');
        RETURN gen_random_uuid()::text;
      END;
      $$;
      CREATE TABLE notes (id varchar(36) PRIMARY KEY DEFAULT next_note_key());
    `;
    const applied = resultValue(await service.applySchema(sql, { users: defaultSeeds.users }));
    expect((await db.query("SELECT is_called FROM note_key_calls")).rows).toEqual([{ is_called: false }]);

    expect((await service.load()).toJSON()).toEqual(applied.toJSON());
    expect((await db.query("SELECT is_called FROM note_key_calls")).rows).toEqual([{ is_called: false }]);
  });

  it.each([
    {
      sql: "CREATE TABLE note (code text PRIMARY KEY); CREATE TABLE notes (code text PRIMARY KEY);",
      code: "entity_name_collision",
      message: "Entity table names must resolve to distinct entity names.",
    },
    {
      sql: "DROP TABLE users;",
      code: "incompatible_users_table_structure",
      message: "The built-in users table must retain its identity fields and primary key.",
    },
    {
      sql: "ALTER TABLE users DROP COLUMN \"tenantId\";",
      code: "incompatible_users_table_structure",
      message: "The built-in users table must retain its identity fields and primary key.",
    },
  ])("rejects invalid metadata on load: $sql", async ({ sql, code, message }) => {
    const db = resultValue(await createPostgresDb("", {}));
    try {
      await db.exec(sql);
      await expect(db.getRepository("EntitySchema").findEntitySchema()).resolves.toMatchObject({
        ok: false,
        error: { code, message },
      });
    }
    finally {
      await db.close();
    }
  });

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
      const entitySchema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      expect(
        entitySchema.listEntityTypeMetadata().find(entity => entity.table === "group_labels")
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

function setup(sessions: SessionService) {
  return {
    sessions,
    async [Symbol.asyncDispose]() {
      await sessions.close();
    },
  };
}
