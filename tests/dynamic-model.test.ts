import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import { createData, defaultSeeds, defaultSql } from "../src/api/db/default-data";
import { generateSeeds } from "../src/api/db/generate-seeds";
import { introspect, recordKey } from "../src/api/db/model";
import { DatabaseSessions } from "../src/api/db/session-store";
import type { Snapshots } from "../src/api/db/snapshots";
import { findScenario } from "../src/scenarios";
import { recordTitle } from "../src/components/pm-app/record-title";

const sqlite = await initSqlJs();
const custom = `CREATE TABLE teams (code TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE assignments (teamCode TEXT NOT NULL REFERENCES teams(code), userId TEXT NOT NULL REFERENCES users(id),
  summary TEXT, PRIMARY KEY (teamCode, userId));
CREATE TABLE notes (body TEXT NOT NULL);`;

it("introspects composite keys, foreign keys, and rowid records from SQLite", () => {
  const db = new sqlite.Database();
  try {
    createData(db, custom, {
      users: defaultSeeds.users,
      teams: [{ code: "a", name: "Team A" }],
      assignments: [
        { teamCode: "a", userId: "alice", summary: "A related record title that is long" },
      ],
      notes: [{ body: "Hello" }],
    });
    const model = introspect(db);
    expect(model.entities.find(entity => entity.table === "assignments")).toMatchObject({
      key: ["teamCode", "userId"],
      foreignKeys: [
        { columns: ["userId"], target: "users" },
        { columns: ["teamCode"], target: "teams" },
      ],
    });
    const notes = model.entities.find(entity => entity.table === "notes")!;
    expect(notes.rowid).toBe(true);
    expect(recordKey(notes, { rowid: 1, body: "Hello" })).toEqual({ rowid: 1 });
  }
  finally {
    db.close();
  }
});

it("keeps the active database when schema or seeds fail to apply", async () => {
  const values = new Map<string, Uint8Array>();
  const snapshots: Snapshots = {
    read: async key => values.get(key),
    write: async (key, value) => {
      values.set(key, value);
    },
    clear: async () => values.clear(),
  };
  const sessions = new DatabaseSessions(async () => sqlite, snapshots);
  const scenario = findScenario("abac")!;
  await sessions.use("dynamic", scenario, () => undefined);
  const before = values.get("dynamic/v3/abac")!;
  await expect(
    sessions.apply("dynamic", scenario, "CREATE TABLE bad (", { users: defaultSeeds.users }),
  ).rejects.toThrow();
  await expect(
    sessions.apply("dynamic", scenario, custom, {
      users: defaultSeeds.users,
      assignments: [{ teamCode: "missing", userId: "alice" }],
    }),
  ).rejects.toThrow();
  expect(values.get("dynamic/v3/abac")).toEqual(before);
  const model = await sessions.apply("dynamic", scenario, custom, {
    users: defaultSeeds.users,
    teams: [{ code: "a", name: "A" }],
    assignments: [{ teamCode: "a", userId: "alice" }],
  });
  expect(model.entities.some(entity => entity.table === "assignments")).toBe(true);
});

describe("related title", () => {
  const entity = {
    name: "Assignment",
    table: "assignments",
    key: ["teamCode", "userId"],
    rowid: false,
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
});

it("generates deterministic seeds in dependency order", () => {
  const db = new sqlite.Database();
  try {
    createData(db, defaultSql, defaultSeeds);
    const model = introspect(db);
    const seeds = generateSeeds(model);
    expect(Object.keys(seeds).indexOf("projects")).toBeLessThan(
      Object.keys(seeds).indexOf("project_memberships"),
    );
    const trial = new sqlite.Database();
    try {
      createData(trial, defaultSql, seeds);
      expect(introspect(trial).entities.length).toBe(model.entities.length);
    }
    finally {
      trial.close();
    }
  }
  finally {
    db.close();
  }
});
