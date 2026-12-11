import { describe, expect, it } from "vitest";
import { defaultSeeds } from "../src/api/db/default-data";
import { generateSeeds } from "../src/api/db/generate-seeds";
import { recordKey } from "../src/api/db/model";
import { PostgresSessions } from "../src/api/db/postgres-sessions";
import { introspectPostgres } from "../src/api/db/postgres-model";
import { createPostgresCandidate, postgresDefaultSql } from "../src/api/db/postgres-schema";
import type { Snapshots } from "../src/api/db/snapshots";
import { findScenario } from "../src/scenarios";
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
    const snapshots: Snapshots = {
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
    const scenario = findScenario("abac")!;
    await sessions.use("dynamic", scenario, async () => undefined);
    const before = values.get("dynamic/postgres-v1/abac")!;
    await expect(
      sessions.apply("dynamic", scenario, "CREATE TABLE bad (", { users: defaultSeeds.users }),
    ).rejects.toThrow();
    await expect(
      sessions.apply("dynamic", scenario, custom, {
        users: defaultSeeds.users,
        assignments: [{ teamCode: "missing", userId: "alice" }],
      }),
    ).rejects.toThrow();
    expect(values.get("dynamic/postgres-v1/abac")).toEqual(before);
    const model = await sessions.apply("dynamic", scenario, custom, {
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

  it("generates deterministic seeds in dependency order", async () => {
    const db = await createPostgresCandidate(postgresDefaultSql, defaultSeeds);
    try {
      const model = await introspectPostgres(db);
      const seeds = generateSeeds(model);
      expect(Object.keys(seeds).indexOf("projects")).toBeLessThan(
        Object.keys(seeds).indexOf("project_memberships"),
      );
      expect(generateSeeds(model)).toEqual(seeds);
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
});
