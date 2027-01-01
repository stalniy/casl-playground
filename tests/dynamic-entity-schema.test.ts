import { resultValue } from "./result-value.ts";
import { describe, expect, it } from "vitest";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds.ts";
import { generateSeeds } from "../src/api/domain/seeds/generateSeeds.ts";
import { recordKey } from "../src/utils.ts";
import { SessionService } from "../src/api/app/services/SessionService.ts";
import { EntitySchemaRepository } from "../src/api/infra/repositories/EntitySchemaRepository.ts";
import { createEntitySchemaService } from "./entity-schema-service.ts";
import { createPostgresDb, openTestDatabase } from "./postgres-db.ts";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema.ts";
import { recordTitle } from "../src/ui/pm-app/record-title.ts";

describe("Dynamic entity schema", () => {
  const custom = `CREATE TABLE teams (code TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE assignments ("teamCode" TEXT NOT NULL REFERENCES teams(code), "userId" TEXT NOT NULL REFERENCES users(id),
  summary TEXT, PRIMARY KEY ("teamCode", "userId"));
CREATE TABLE notes (code TEXT PRIMARY KEY, body TEXT NOT NULL);`;

  it("discovers public users and prefixed user tables but not internal tables", async () => {
    await using db = resultValue(await createPostgresDb(
      "CREATE TABLE playground_notes (code TEXT PRIMARY KEY);",
      { users: defaultSeeds.users },
    ));

    const entitySchema = resultValue(await db.getRepository("EntitySchema").findEntitySchema());
    expect(entitySchema.listEntityTypeMetadata().map(entity => entity.table)).toEqual([
      "playground_notes",
      "users",
    ]);

    const { rows } = await db.query(`
      SELECT schemaname, tablename FROM pg_tables
      WHERE tablename IN ('playground_entity_schema', 'playground_policy')
      ORDER BY tablename
    `);
    expect(rows).toEqual([
      { schemaname: "casl-playground", tablename: "playground_entity_schema" },
      { schemaname: "casl-playground", tablename: "playground_policy" },
    ]);
  });

  it("introspects composite keys and foreign keys from PostgreSQL", async () => {
    const db = resultValue(await createPostgresDb(custom, {
      users: defaultSeeds.users,
      teams: [{ code: "a", name: "Team A" }],
      assignments: [
        { teamCode: "a", userId: "alice", summary: "A related record title that is long" },
      ],
      notes: [{ code: "n", body: "Hello" }],
    }));
    try {
      const entitySchema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      expect(entitySchema.listEntityTypeMetadata().find(entity => entity.table === "assignments")).toMatchObject({
        key: ["teamCode", "userId"],
        foreignKeys: expect.arrayContaining([
          expect.objectContaining({ columns: ["userId"], target: "users" }),
          expect.objectContaining({ columns: ["teamCode"], target: "teams" }),
        ]),
      });
      const notes = entitySchema.listEntityTypeMetadata().find(entity => entity.table === "notes")!;
      expect(recordKey(notes, { code: "n", body: "Hello" })).toEqual({ code: "n" });
    }
    finally {
      await db.close();
    }
  }, 30000);

  it("keeps the active database when schema or seeds fail to apply", async () => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const { sessions } = fixture;
    const before = resultValue(await sessions.use("dynamic", ({ db }) =>
      db.getRepository("EntitySchema").findEntitySchema()));
    await expect(
      sessions.use("dynamic", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema("CREATE TABLE bad (", { users: defaultSeeds.users })),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      sessions.use("dynamic", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(custom, {
          users: defaultSeeds.users,
          assignments: [{ teamCode: "missing", userId: "alice" }],
        })),
    ).resolves.toMatchObject({ ok: false });
    await expect(sessions.use("dynamic", ({ db, store }) =>
      createEntitySchemaService(db, store).validateSchema(custom.replace(
        "REFERENCES teams(code)",
        "REFERENCES teams(code) DEFERRABLE INITIALLY DEFERRED",
      ), {
        users: defaultSeeds.users,
        assignments: [{ teamCode: "missing", userId: "alice" }],
      }))).resolves.toMatchObject({
      ok: false,
      error: { code: "commit_constraint_violation", details: { sqlState: "23503" }, message: expect.stringContaining("foreign key constraint") },
    });
    await expect(
      sessions.use("dynamic", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(custom, {
          users: [{ id: "invalid id", name: "Alice", role: "viewer", tenantId: "one" }],
        })),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "no_valid_user", message: expect.stringContaining("non-empty id") },
    });
    const after = resultValue(await sessions.use("dynamic", ({ db }) =>
      db.getRepository("EntitySchema").findEntitySchema()));
    expect(after.toJSON()).toEqual(before.toJSON());
    const entitySchema = resultValue(await sessions.use("dynamic", ({ db, store }) =>
      createEntitySchemaService(db, store).applySchema(custom, {
        users: defaultSeeds.users,
        teams: [{ code: "a", name: "A" }],
        assignments: [{ teamCode: "a", userId: "alice" }],
      })));
    expect(entitySchema.listEntityTypeMetadata().some(entity => entity.table === "assignments")).toBe(true);
  }, 30000);

  it.each([
    { id: "invalid id", name: "Alice", role: "viewer", tenantId: "one" },
    { id: "alice", name: "\t\u00a0\n", role: "viewer", tenantId: "one" },
  ])("rejects a draft with no usable identity ($id, $name)", async (user) => {
    await using fixture = setup(new SessionService(openTestDatabase));
    await expect(fixture.sessions.use("dynamic", ({ db, store }) =>
      createEntitySchemaService(db, store).validateSchema(custom, {
        users: [user],
      }))).resolves.toMatchObject({
      ok: false,
      error: { code: "no_valid_user", message: expect.stringContaining("non-empty id") },
    });
  });

  describe("when choosing a related title", () => {
    const entity = {
      name: "Assignment",
      table: "assignments",
      key: ["teamCode", "userId"],
      columns: [],
      foreignKeys: [],
    };
    it("uses preferred fields and truncates long summary only", () => {
      expect(recordTitle(entity, { name: "  ", title: " Title ", summary: "Ignored" })).toBe("Title");
      expect(recordTitle(entity, { summary: "12345678901234567890" })).toBe("12345678901234567890");
      expect(recordTitle(entity, { summary: "123456789012345678901" })).toBe("12345678901234567890…");
      expect(recordTitle(entity, { teamCode: "a", userId: "alice" })).toBe(
        "Assignment teamCode=a, userId=alice",
      );
    });
  }, 30000);

  it("generates valid seeds in dependency order", async () => {
    const db = resultValue(await createPostgresDb(DEFAULT_SCHEMA_SQL, defaultSeeds));
    try {
      const entitySchema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      const seeds = resultValue(await generateSeeds(entitySchema, defaultSeeds.users));
      expect(Object.keys(seeds).indexOf("projects")).toBeLessThan(
        Object.keys(seeds).indexOf("project_memberships"),
      );
      const trial = resultValue(await createPostgresDb(DEFAULT_SCHEMA_SQL, seeds));
      try {
        const trialEntitySchema = resultValue(
          await new EntitySchemaRepository(trial).findEntitySchema(),
        );
        expect(trialEntitySchema.listEntityTypeMetadata().length)
          .toBe(entitySchema.listEntityTypeMetadata().length);
      }
      finally {
        await trial.close();
      }
    }
    finally {
      await db.close();
    }
  }, 30000);

  it("randomly selects enum labels for users and required, optional, and defaulted columns", async () => {
    const db = resultValue(await createPostgresDb(`
      CREATE TYPE choice AS ENUM ('first', 'middle', 'last');
      ALTER TABLE users
        ALTER COLUMN role TYPE choice USING role::choice,
        ALTER COLUMN "tenantId" TYPE choice USING "tenantId"::choice;
      CREATE TABLE items (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        required choice NOT NULL,
        optional choice,
        defaulted choice NOT NULL DEFAULT 'first',
        "userId" TEXT NOT NULL REFERENCES users(id)
      );
    `, {}));
    const originalUsers = structuredClone(defaultSeeds.users);
    try {
      const entitySchema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      const seeds = resultValue(await generateSeeds(entitySchema, defaultSeeds.users));
      const labels = ["first", "middle", "last"];
      for (const [index, user] of seeds.users.entries()) {
        expect(user).toMatchObject({
          id: originalUsers[index].id,
        });
        expect(user.name).toEqual(expect.any(String));
        expect(labels).toContain(user.role);
        expect(labels).toContain(user.tenantId);
      }
      for (const field of ["required", "optional", "defaulted"])
        expect(labels).toContain(seeds.items[0][field]);
      for (const item of seeds.items)
        expect(seeds.users.some(user => user.id === item.userId)).toBe(true);
      expect(defaultSeeds.users).toEqual(originalUsers);
      resultValue(await new EntitySchemaRepository(db).applySeeds(seeds));
      expect((await db.query("SELECT * FROM items")).rows).toHaveLength(seeds.items.length);
    }
    finally {
      await db.close();
    }
  }, 30000);
});

function setup(sessions: SessionService) {
  return {
    sessions,
    async [Symbol.asyncDispose]() {
      await sessions.close();
    },
  };
}
