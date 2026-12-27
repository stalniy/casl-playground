import { resultValue } from "./result-value";
import { describe, expect, it } from "vitest";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import { generateSeeds } from "../src/api/infrastructure/seeds/generate-seeds";
import { recordKey } from "../src/utils";
import { PostgresSessions } from "../src/api/infrastructure/db/postgres-sessions";
import { findEntitySchema } from "../src/api/infrastructure/repositories/entity-schema-repository";
import { applySeeds, createPostgresDb, postgresDefaultSql } from "../src/api/infrastructure/db/postgres-schema";
import { recordTitle } from "../src/ui/pm-app/record-title";

describe("Dynamic model", () => {
  const custom = `CREATE TABLE teams (code TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE assignments ("teamCode" TEXT NOT NULL REFERENCES teams(code), "userId" TEXT NOT NULL REFERENCES users(id),
  summary TEXT, PRIMARY KEY ("teamCode", "userId"));
CREATE TABLE notes (code TEXT PRIMARY KEY, body TEXT NOT NULL);`;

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
      const model = resultValue(await findEntitySchema(db));
      expect(model.getEntityTypes().find(entity => entity.table === "assignments")).toMatchObject({
        key: ["teamCode", "userId"],
        foreignKeys: expect.arrayContaining([
          expect.objectContaining({ columns: ["userId"], target: "users" }),
          expect.objectContaining({ columns: ["teamCode"], target: "teams" }),
        ]),
      });
      const notes = model.getEntityTypes().find(entity => entity.table === "notes")!;
      expect(recordKey(notes, { code: "n", body: "Hello" })).toEqual({ code: "n" });
    }
    finally {
      await db.close();
    }
  }, 30000);

  it("keeps the active database when schema or seeds fail to apply", async () => {
    await using fixture = setup(new PostgresSessions());
    const { sessions } = fixture;
    await sessions.run("dynamic", async () => undefined);
    const before = resultValue(await sessions.run("dynamic", tx => findEntitySchema(tx)));
    await expect(
      sessions.apply("dynamic", "CREATE TABLE bad (", { users: defaultSeeds.users }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      sessions.apply("dynamic", custom, {
        users: defaultSeeds.users,
        assignments: [{ teamCode: "missing", userId: "alice" }],
      }),
    ).resolves.toMatchObject({ ok: false });
    await expect(sessions.apply("dynamic", custom.replace(
      "REFERENCES teams(code)",
      "REFERENCES teams(code) DEFERRABLE INITIALLY DEFERRED",
    ), {
      users: defaultSeeds.users,
      assignments: [{ teamCode: "missing", userId: "alice" }],
    }, false)).resolves.toMatchObject({
      ok: false,
      error: { kind: "invalid", message: expect.stringContaining("foreign key constraint") },
    });
    await expect(sessions.apply("dynamic", custom.replace(
      "REFERENCES teams(code)",
      "REFERENCES teams(code) DEFERRABLE INITIALLY DEFERRED",
    ), {
      users: defaultSeeds.users,
      assignments: [{ teamCode: "missing", userId: "alice" }],
    })).resolves.toMatchObject({
      ok: false,
      error: { kind: "invalid", message: expect.stringContaining("foreign key constraint") },
    });
    expect(resultValue(await sessions.run("dynamic", tx => findEntitySchema(tx))).toJSON()).toEqual(before.toJSON());
    const model = resultValue(await sessions.apply("dynamic", custom, {
      users: defaultSeeds.users,
      teams: [{ code: "a", name: "A" }],
      assignments: [{ teamCode: "a", userId: "alice" }],
    }));
    expect(model.sessionId).not.toBe("dynamic");
    expect(model.entities.some(entity => entity.table === "assignments")).toBe(true);
    expect((await sessions.run(model.sessionId, db => db.query("SELECT * FROM teams"))).rows)
      .toEqual([{ code: "a", name: "A" }]);
    expect(resultValue(await sessions.run("dynamic", tx => findEntitySchema(tx))).toJSON()).toEqual(before.toJSON());
  }, 30000);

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
    const db = resultValue(await createPostgresDb(postgresDefaultSql, defaultSeeds));
    try {
      const model = resultValue(await findEntitySchema(db));
      const seeds = resultValue(await generateSeeds(model));
      expect(Object.keys(seeds).indexOf("projects")).toBeLessThan(
        Object.keys(seeds).indexOf("project_memberships"),
      );
      const trial = resultValue(await createPostgresDb(postgresDefaultSql, seeds));
      try {
        expect((resultValue(await findEntitySchema(trial))).getEntityTypes().length)
          .toBe(model.getEntityTypes().length);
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
      const model = resultValue(await findEntitySchema(db));
      const seeds = resultValue(await generateSeeds(model));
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
      resultValue(await applySeeds(db, seeds));
      expect((await db.query("SELECT * FROM items")).rows).toHaveLength(seeds.items.length);
    }
    finally {
      await db.close();
    }
  }, 30000);
});

function setup(sessions: PostgresSessions) {
  return {
    sessions,
    async [Symbol.asyncDispose]() { await sessions.close(); },
  };
}
