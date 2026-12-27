import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PostgresSessions } from "../src/api/infrastructure/db/postgres-sessions";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import { postgresDefaultSql } from "../src/api/infrastructure/db/postgres-schema";
import { persistentSessions } from "./persistent-sessions";
import { createDbAdapter } from "../src/api/infrastructure/db/createDbAdapter";
import { success } from "../src/api/domain/result";
import type { ExecutionTrace } from "../src/api/application/trace";

const name = (sessions: PostgresSessions, session = "test") => sessions.run(session, async tx =>
  (await tx.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name);

describe("Session persistence", () => {
  it("rolls back failed requests, enforces foreign keys and persists committed changes", async () => {
    const storage = persistentSessions();
    const { sessions } = storage;
    try {
      expect(await name(sessions)).toBe("Atlas API");
      await expect(sessions.run("test", db => createDbAdapter(db, { sql: [], steps: [], authorization: [] }).transaction(async (tx) => {
        await tx.query("UPDATE projects SET name = 'Unsaved change' WHERE id = 'atlas'");
        throw new Error("Request failed");
      }))).rejects.toThrow("Request failed");
      expect(await name(sessions)).toBe("Atlas API");
      await expect(sessions.run("test", tx => tx.query("DELETE FROM workspaces WHERE id = 'platform'")))
        .rejects.toThrow("foreign key");
      await sessions.run("test", async (db) => {
        const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
        const syncToFs = db.syncToFs.bind(db);
        const syncedStatements: (string | undefined)[] = [];
        const sync = vi.spyOn(db, "syncToFs").mockImplementation(async () => {
          syncedStatements.push(trace.sql.at(-1)?.sql);
          await syncToFs();
        });
        await createDbAdapter(db, trace).transaction(async (tx) => {
          await tx.query("UPDATE projects SET name = 'Durable change' WHERE id = 'atlas'");
          return success(undefined);
        });
        expect(syncedStatements).toContain("COMMIT");
        sync.mockRestore();
      });
      expect(await name(await storage.reload())).toBe("Durable change");
    }
    finally {
      await storage.close();
    }
  });

  it("opens one database and allows concurrent requests", async () => {
    const open = vi.fn(() => PGlite.create());
    const sessions = new PostgresSessions(open);
    try {
      let release!: () => void;
      let started!: () => void;
      const paused = new Promise<void>((resolve) => {
        release = resolve;
      });
      const inserting = new Promise<void>((resolve) => {
        started = resolve;
      });
      const secondStarted = vi.fn();
      const warmup = sessions.warmup("test");
      const first = sessions.run("test", async (tx) => {
        await tx.query("INSERT INTO workspaces VALUES ('first', 'first', 'tenant-1')");
        started();
        await paused;
      });
      const second = sessions.run("test", async (tx) => {
        secondStarted();
        await inserting;
        expect((await tx.query("SELECT id FROM workspaces WHERE id = 'first'")).rows).toEqual([{ id: "first" }]);
        await tx.query("INSERT INTO workspaces VALUES ('second', 'second', 'tenant-1')");
      });
      try {
        await inserting;
        expect(secondStarted).toHaveBeenCalledOnce();
        await second;
      }
      finally {
        release();
        await Promise.all([warmup, first, second]);
      }
      expect(open).toHaveBeenCalledTimes(1);
      const rows = await sessions.run("test", tx => tx.query("SELECT id FROM workspaces WHERE id IN ('first', 'second') ORDER BY id"));
      expect(rows.rows).toEqual([{ id: "first" }, { id: "second" }]);
    }
    finally {
      await sessions.close();
    }
  });

  it("continues requests against the previous session during schema application", async () => {
    let release!: () => void;
    let opening!: () => void;
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    const creating = new Promise<void>((resolve) => {
      opening = resolve;
    });
    let finishRequest!: () => void;
    let requestStarted!: () => void;
    const requestPaused = new Promise<void>((resolve) => {
      finishRequest = resolve;
    });
    const requesting = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    const open = vi.fn(() => PGlite.create()).mockImplementationOnce(() => PGlite.create())
      .mockImplementationOnce(async () => {
        opening();
        await paused;
        return PGlite.create();
      });
    const sessions = new PostgresSessions(open);
    try {
      await sessions.warmup("test");
      const applied = sessions.apply("test", postgresDefaultSql, defaultSeeds);
      await creating;
      const pendingRequest = sessions.run("test", async (db) => {
        await db.query("UPDATE projects SET name = 'Previous edit' WHERE id = 'atlas'");
        requestStarted();
        await requestPaused;
        return (await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name;
      });
      await requesting;
      release();
      const { sessionId } = resultValue(await applied);
      expect(await name(sessions, sessionId)).toBe("Atlas API");
      finishRequest();
      expect(await pendingRequest).toBe("Previous edit");
      expect(await name(sessions)).toBe("Previous edit");
    }
    finally {
      release();
      finishRequest();
      await sessions.close();
    }
  });

  it("retries opening a session after a failed warmup", async () => {
    const open = vi.fn(() => PGlite.create())
      .mockRejectedValueOnce(new Error("Database unavailable"));
    const sessions = new PostgresSessions(open);
    try {
      await expect(sessions.warmup("test")).rejects.toThrow("Database unavailable");
      expect(await name(sessions)).toBe("Atlas API");
      expect(open).toHaveBeenCalledTimes(2);
    }
    finally {
      await sessions.close();
    }
  });

  it("creates atomic durable sessions for schema application and reset", async () => {
    const storage = persistentSessions();
    try {
      const { sessions } = storage;
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      resultValue(await sessions.apply("test", postgresDefaultSql, seeds, false));
      expect(await name(sessions)).toBe("Atlas API");
      const { sessionId } = resultValue(await sessions.apply("test", postgresDefaultSql, seeds));
      expect(sessionId).not.toBe("test");
      expect(await name(sessions)).toBe("Atlas API");
      expect(await name(sessions, sessionId)).toBe("Applied");
      await expect(sessions.apply(sessionId, "COMMIT; CREATE TABLE example (code text primary key)", seeds))
        .resolves.toMatchObject({ ok: false });
      expect(await name(sessions, sessionId)).toBe("Applied");
      const restarted = await storage.reload();
      expect(await name(restarted, sessionId)).toBe("Applied");
      const reset = await restarted.resetAll();
      expect(reset.sessionId).not.toBe(sessionId);
      expect(reset.sessionId).not.toBe("test");
      expect(await name(restarted, reset.sessionId)).toBe("Atlas API");
      const reopened = await storage.reload();
      expect(await name(reopened, reset.sessionId)).toBe("Atlas API");
      expect(await name(reopened, sessionId)).toBe("Applied");
      expect(await name(reopened)).toBe("Atlas API");
    }
    finally {
      await storage.close();
    }
  });
});
