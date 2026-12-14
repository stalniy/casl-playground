import { describe, expect, it } from "vitest";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
import { generateSeeds } from "../src/api/services/seeds/generate-seeds";
import { recordKey } from "../src/api/db/model";
import { PostgresSessions } from "../src/api/db/postgres-sessions";
import { introspectPostgres } from "../src/api/db/postgres-model";
import { applySeeds, createPostgresCandidate, postgresDefaultSql } from "../src/api/db/postgres-schema";
import type { DbSnapshotRepository } from "../src/api/repositories/db-snapshot-repository";
import { recordTitle } from "../src/components/pm-app/record-title";

describe("Dynamic model", () => {
  const custom = `CREATE TABLE teams (code TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE assignments ("teamCode" TEXT NOT NULL REFERENCES teams(code), "userId" TEXT NOT NULL REFERENCES users(id),
  summary TEXT, PRIMARY KEY ("teamCode", "userId"));
CREATE TABLE notes (code TEXT PRIMARY KEY, body TEXT NOT NULL);`;

  it("introspects composite keys and foreign keys from PostgreSQL", async () => {
    const db = await createPostgresCandidate(custom, {
      users: defaultSeeds.users,
      teams: [{ code: "a", name: "Team A" }],
      assignments: [
        { teamCode: "a", userId: "alice", summary: "A related record title that is long" },
      ],
      notes: [{ code: "n", body: "Hello" }],
    });
    try {
      const model = await introspectPostgres(db);
      expect(model.entities.find(entity => entity.table === "assignments")).toMatchObject({
        key: ["teamCode", "userId"],
        foreignKeys: expect.arrayContaining([
          expect.objectContaining({ columns: ["userId"], target: "users" }),
          expect.objectContaining({ columns: ["teamCode"], target: "teams" }),
        ]),
      });
      const notes = model.entities.find(entity => entity.table === "notes")!;
      expect(recordKey(notes, { code: "n", body: "Hello" })).toEqual({ code: "n" });
    }
    finally {
      await db.close();
    }
  }, 30000);

  it("keeps the active database when schema or seeds fail to apply", async () => {
    const values = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    const snapshots: DbSnapshotRepository = {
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
    };
    const sessions = new PostgresSessions(snapshots);
    await sessions.use("dynamic", async () => undefined);
    const before = values.get("dynamic/postgres-v2")!;
    await expect(
      sessions.apply("dynamic", "CREATE TABLE bad (", { users: defaultSeeds.users }),
    ).rejects.toThrow();
    await expect(
      sessions.apply("dynamic", custom, {
        users: defaultSeeds.users,
        assignments: [{ teamCode: "missing", userId: "alice" }],
      }),
    ).rejects.toThrow();
    expect(values.get("dynamic/postgres-v2")).toEqual(before);
    const model = await sessions.apply("dynamic", custom, {
      users: defaultSeeds.users,
      teams: [{ code: "a", name: "A" }],
      assignments: [{ teamCode: "a", userId: "alice" }],
    });
    expect(model.entities.some(entity => entity.table === "assignments")).toBe(true);
  }, 30000);

  describe("related title", () => {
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
    const db = await createPostgresCandidate(postgresDefaultSql, defaultSeeds);
    try {
      const model = await introspectPostgres(db);
      const seeds = await generateSeeds(model);
      expect(Object.keys(seeds).indexOf("projects")).toBeLessThan(
        Object.keys(seeds).indexOf("project_memberships"),
      );
      const trial = await createPostgresCandidate(postgresDefaultSql, seeds);
      try {
        expect((await introspectPostgres(trial)).entities.length).toBe(model.entities.length);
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
    const db = await createPostgresCandidate(`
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
    `, {});
    const originalUsers = structuredClone(defaultSeeds.users);
    try {
      const model = await introspectPostgres(db);
      const seeds = await generateSeeds(model);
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
      await applySeeds(db, seeds);
      expect((await db.query("SELECT * FROM items")).rows).toHaveLength(seeds.items.length);
    }
    finally {
      await db.close();
    }
  }, 30000);
});
