import { expect, it } from "vitest";
import { PostgresSessions } from "../src/api/db/postgres-sessions";
import type { Snapshots } from "../src/api/db/snapshots";
import { findScenario } from "../src/scenarios";

const scenario = findScenario("abac")!;

it("discards an in-memory commit when durable persistence fails, and keeps foreign keys enabled", async () => {
  const values = new Map<string, Uint8Array>();
  let failing = false;
  const snapshots: Snapshots = {
    read: async key => values.get(key),
    write: async (key, value) => {
      if (failing) throw new Error("Storage quota");
      values.set(key, value);
    },
    clear: async () => { values.clear(); },
  };
  const sessions = new PostgresSessions(snapshots);
  const name = () => sessions.use("test", scenario, async db => (await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name);
  expect(await name()).toBe("Atlas API");
  failing = true;
  await expect(sessions.use("test", scenario, async (db, commit) => {
    await db.query("UPDATE projects SET name = 'Unsaved change' WHERE id = 'atlas'");
    commit();
  })).rejects.toThrow("Storage quota");
  expect(await name()).toBe("Atlas API");
  failing = false;
  await expect(sessions.use("test", scenario, db => db.query("DELETE FROM workspaces WHERE id = 'platform'")))
    .rejects.toThrow("foreign key");
  await sessions.use("test", scenario, async (db, commit) => {
    await db.query("UPDATE projects SET name = 'Durable change' WHERE id = 'atlas'");
    commit();
  });
  const restarted = new PostgresSessions(snapshots);
  expect(await restarted.use("test", scenario, async db => (await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name)).toBe("Durable change");
}, 30000);

it("serializes requests while a snapshot is being written", async () => {
  const values = new Map<string, Uint8Array>();
  const snapshots: Snapshots = {
    read: async key => values.get(key),
    write: async (key, value) => {
      await new Promise(resolve => setTimeout(resolve, 5));
      values.set(key, value);
    },
    clear: async () => { values.clear(); },
  };
  const sessions = new PostgresSessions(snapshots);
  await Promise.all(["first", "second"].map(id => sessions.use("test", scenario, async (db, commit) => {
    await db.query("INSERT INTO workspaces VALUES ($1, $2, $3)", [id, id, "tenant-1"]);
    commit();
  })));
  const count = await sessions.use("test", scenario, async db => Number((await db.query<{ count: number }>("SELECT COUNT(*) FROM workspaces")).rows[0].count));
  expect(count).toBe(5);
}, 30000);
