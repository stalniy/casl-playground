import { describe, expect, it, vi } from "vitest";
import { PostgresSessions } from "../src/api/db/postgres-sessions";
import type { DbSnapshotRepository } from "../src/api/repositories/db-snapshot-repository";

import { defaultSeeds } from "../src/api/services/seeds/default-data";
import { postgresDefaultSql } from "../src/api/db/postgres-schema";

describe("Session persistence", () => {
  it("discards an in-memory commit when durable persistence fails, and keeps foreign keys enabled", async () => {
    const values = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    let failing = false;
    const snapshots: DbSnapshotRepository = {
      read: async key => values.get(key),
      revision: async (key: string) => revisions.get(key),
      write: async (key, value) => {
        if (failing) throw new Error("Storage quota");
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
    const name = () => sessions.use("test", async db => (await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name);
    expect(await name()).toBe("Atlas API");
    failing = true;
    await expect(sessions.use("test", async (db) => {
      await db.query("UPDATE projects SET name = 'Unsaved change' WHERE id = 'atlas'");
    })).rejects.toThrow("Storage quota");
    expect(await name()).toBe("Atlas API");
    failing = false;
    await expect(sessions.use("test", db => db.query("DELETE FROM workspaces WHERE id = 'platform'")))
      .rejects.toThrow("foreign key");
    await sessions.use("test", async (db) => {
      await db.query("UPDATE projects SET name = 'Durable change' WHERE id = 'atlas'");
    });
    const restarted = new PostgresSessions(snapshots);
    expect(await restarted.use("test", async db => (await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name)).toBe("Durable change");
  }, 30000);

  it("serializes requests while a snapshot is being written", async () => {
    const values = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    const snapshots: DbSnapshotRepository = {
      read: async key => values.get(key),
      revision: async (key: string) => revisions.get(key),
      write: async (key, value) => {
        await new Promise(resolve => setTimeout(resolve, 5));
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
    await Promise.all(["first", "second"].map(id => sessions.use("test", async (db) => {
      await db.query("INSERT INTO workspaces VALUES ($1, $2, $3)", [id, id, "tenant-1"]);
    })));
    const count = await sessions.use("test", async db => Number((await db.query<{ count: number }>("SELECT COUNT(*) FROM workspaces")).rows[0].count));
    expect(count).toBe(5);
  }, 30000);

  function memorySnapshots() {
    const values = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    const snapshots: DbSnapshotRepository = {
      read: vi.fn(async key => values.get(key)),
      revision: vi.fn(async key => revisions.get(key)),
      write: vi.fn(async (key, value) => {
        const revision = crypto.randomUUID();
        values.set(key, value);
        revisions.set(key, revision);
        return revision;
      }),
      clear: async (prefix) => {
        for (const key of values.keys()) {
          if (key.startsWith(prefix)) {
            values.delete(key);
            revisions.delete(key);
          }
        }
      },
    };
    return { snapshots, values, revisions };
  }

  function workerLock() {
    const pending = new Map<string, Promise<unknown>>();
    return <T>(key: string, work: () => Promise<T>): Promise<T> => {
      const next = (pending.get(key) ?? Promise.resolve()).then(work, work);
      pending.set(key, next);
      return next;
    };
  }

  it("reuses the live database and reads only revisions until another worker changes it", async () => {
    const { snapshots } = memorySnapshots();
    const lock = workerLock();
    const first = new PostgresSessions(snapshots, lock);
    const second = new PostgresSessions(snapshots, lock);
    await first.use("test", async () => undefined);
    const db = await first.use("test", async (db) => {
      await db.exec(`
        CREATE TEMP TABLE live_only (id integer);
        CREATE FUNCTION rename_project(new_name text) RETURNS void LANGUAGE sql AS $$
          UPDATE projects SET name = new_name WHERE id = 'atlas';
        $$;
      `);
      return db;
    });
    vi.mocked(snapshots.read).mockClear();
    vi.mocked(snapshots.write).mockClear();
    await first.use("test", async (live) => {
      expect(live).toBe(db);
      expect((await live.query("SELECT * FROM live_only")).rows).toEqual([]);
    });
    expect(snapshots.read).not.toHaveBeenCalled();
    expect(snapshots.write).not.toHaveBeenCalled();
    await first.use("test", async (live) => {
      expect(live).toBe(db);
      await live.query("UPDATE projects SET name = 'Saved' WHERE id = 'atlas'");
    });
    expect(snapshots.write).toHaveBeenCalledTimes(1);
    await first.use("test", async (live) => {
      expect(live).toBe(db);
    });
    expect(snapshots.read).not.toHaveBeenCalled();
    await second.use("test", async (live) => {
      expect((await live.query("SELECT name FROM projects WHERE id = 'atlas'")).rows)
        .toEqual([{ name: "Saved" }]);
    });
    await second.use("test", async (live) => {
      await live.query("SELECT rename_project('External')");
    });
    vi.mocked(snapshots.read).mockClear();
    await first.use("test", async (live) => {
      expect(live).not.toBe(db);
      expect((await live.query("SELECT name FROM projects WHERE id = 'atlas'")).rows)
        .toEqual([{ name: "External" }]);
    });
    expect(snapshots.read).toHaveBeenCalledTimes(1);
  }, 30000);

  it("keeps overlapping worker mutations and their persistence inside the shared lock", async () => {
    const { snapshots } = memorySnapshots();
    const lock = workerLock();
    const first = new PostgresSessions(snapshots, lock);
    const second = new PostgresSessions(snapshots, lock);
    await first.use("test", async () => undefined);
    await second.use("test", async () => undefined);
    const write = vi.mocked(snapshots.write).getMockImplementation()!;
    let release!: () => void;
    let writing!: () => void;
    const started = new Promise<void>((resolve) => {
      writing = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(snapshots.write).mockImplementationOnce(async (key, value) => {
      writing();
      await paused;
      return write(key, value);
    });
    const insert = (sessions: PostgresSessions, id: string) => sessions.use("test", async (db) => {
      await db.query("INSERT INTO workspaces VALUES ($1, $2, 'tenant-1')", [id, id]);
    });
    const one = insert(first, "first");
    await started;
    const two = insert(second, "second");
    release();
    await Promise.all([one, two]);
    const restarted = new PostgresSessions(snapshots, lock);
    for (const sessions of [first, second, restarted]) {
      await sessions.use("test", async (db) => {
        expect((await db.query("SELECT id FROM workspaces WHERE id IN ('first', 'second') ORDER BY id")).rows)
          .toEqual([{ id: "first" }, { id: "second" }]);
      });
    }
  }, 30000);

  it("replaces cached databases on apply and reset and detects resets from other workers", async () => {
    const { snapshots } = memorySnapshots();
    const lock = workerLock();
    const first = new PostgresSessions(snapshots, lock);
    const second = new PostgresSessions(snapshots, lock);
    const name = (sessions: PostgresSessions, session = "test") => sessions.use(session, async db =>
      (await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name);
    expect(await name(first)).toBe("Atlas API");
    expect(await name(second)).toBe("Atlas API");
    const seeds = {
      ...defaultSeeds,
      projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
    };
    await first.apply("test", postgresDefaultSql, seeds, false);
    expect(await name(first)).toBe("Atlas API");
    await first.apply("test", postgresDefaultSql, seeds);
    vi.mocked(snapshots.read).mockClear();
    expect(await name(first)).toBe("Applied");
    expect(snapshots.read).not.toHaveBeenCalled();
    expect(await name(second)).toBe("Applied");
    await second.resetAll("test");
    vi.mocked(snapshots.read).mockClear();
    expect(await name(second)).toBe("Atlas API");
    expect(snapshots.read).toHaveBeenCalledTimes(1);
    expect(await name(first)).toBe("Atlas API");
    await first.apply("test", postgresDefaultSql, seeds);
    expect(await name(second)).toBe("Applied");
    await first.apply("unrelated", postgresDefaultSql, seeds);
    await first.resetAll("test");
    expect(await name(second)).toBe("Atlas API");
    expect(await name(first)).toBe("Atlas API");
    expect(await name(first, "unrelated")).toBe("Applied");
  }, 30000);
});
