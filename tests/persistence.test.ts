import { applyModel, validateDraft } from "../src/api/application/model";
import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { openTemporaryDatabase, type openDatabase } from "../src/api/infrastructure/db/createDbAdapter";
import { SessionService } from "../src/api/application/sessionService";
import { defaultSeeds } from "../src/api/infrastructure/seeds/defaultSeeds";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infrastructure/seeds/defaultEntitySchema";
import { persistentSessions } from "./persistent-sessions";

const name = (sessions: SessionService, session = "test") => sessions.use(session, async tx =>
  (await tx.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name);

describe("Session persistence", () => {
  it("rolls back failed requests, enforces foreign keys and persists committed changes", async () => {
    const storage = persistentSessions();
    const { sessions } = storage;
    try {
      expect(await name(sessions)).toBe("Atlas API");
      await expect(sessions.use("test", async (tx) => {
        await tx.query("UPDATE projects SET name = 'Unsaved change' WHERE id = 'atlas'");
        throw new Error("Request failed");
      })).rejects.toThrow("Request failed");
      expect(await name(sessions)).toBe("Atlas API");
      await expect(sessions.use("test", tx => tx.query("DELETE FROM workspaces WHERE id = 'platform'")))
        .rejects.toThrow("foreign key");
      await sessions.use("test", tx => tx.query("UPDATE projects SET name = 'Durable change' WHERE id = 'atlas'"));
      expect(await name(await storage.reload())).toBe("Durable change");
    }
    finally {
      await storage.close();
    }
  });

  it("opens one database for concurrent requests and serializes whole transactions", async () => {
    const open = vi.fn(openTemporaryDatabase);
    const sessions = new SessionService(open);
    try {
      let release!: () => void;
      let started!: () => void;
      const paused = new Promise<void>((resolve) => {
        release = resolve;
      });
      const inserting = new Promise<void>((resolve) => {
        started = resolve;
      });
      const warmup = sessions.warmup("test");
      const first = sessions.use("test", async (tx) => {
        await tx.query("INSERT INTO workspaces VALUES ('first', 'first', 'tenant-1')");
        started();
        await paused;
      });
      const second = sessions.use("test", async (tx) => {
        expect((await tx.query("SELECT id FROM workspaces WHERE id = 'first'")).rows).toEqual([{ id: "first" }]);
        await tx.query("INSERT INTO workspaces VALUES ('second', 'second', 'tenant-1')");
      });
      await inserting;
      release();
      await Promise.all([warmup, first, second]);
      expect(open).toHaveBeenCalledTimes(1);
      const rows = await sessions.use("test", tx => tx.query("SELECT id FROM workspaces WHERE id IN ('first', 'second') ORDER BY id"));
      expect(rows.rows).toEqual([{ id: "first" }, { id: "second" }]);
    }
    finally {
      await sessions.close();
    }
  });

  it("retries opening a session after a failed warmup", async () => {
    const open = vi.fn(openTemporaryDatabase)
      .mockRejectedValueOnce(new Error("Database unavailable"));
    const sessions = new SessionService(open);
    try {
      await expect(sessions.warmup("test")).rejects.toThrow("Database unavailable");
      expect(await name(sessions)).toBe("Atlas API");
      expect(open).toHaveBeenCalledTimes(2);
    }
    finally {
      await sessions.close();
    }
  });

  it("serves the previous generation while a replacement opens and publishes the latest policies", async () => {
    const open = vi.fn<typeof openDatabase>(openTemporaryDatabase);
    const sessions = new SessionService(open);
    let release!: () => void;
    let started!: () => void;
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    const opening = new Promise<void>((resolve) => {
      started = resolve;
    });
    try {
      expect(await name(sessions)).toBe("Atlas API");
      open.mockImplementationOnce(async () => {
        started();
        await paused;
        return openTemporaryDatabase();
      });
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      const applied = applyModel(sessions, "test", DEFAULT_SCHEMA_SQL, seeds);
      await opening;
      expect(await name(sessions)).toBe("Atlas API");
      await sessions.use("test", db =>
        db.query("INSERT INTO playground_policy VALUES ('abac', 'saved during application')"));
      release();
      resultValue(await applied);
      expect(open).toHaveBeenCalledTimes(2);
      expect(open.mock.calls[0][0]).toBe("test");
      expect(open.mock.calls[1][0]).toMatch(/^test\./);
      expect(await name(sessions)).toBe("Applied");
      expect((await sessions.use("test", db => db.query("SELECT source FROM playground_policy"))).rows)
        .toEqual([{ source: "saved during application" }]);
      await sessions.resetAll("test");
      expect(open).toHaveBeenCalledTimes(3);
      expect(open.mock.calls[2][0]).not.toBe(open.mock.calls[1][0]);
      expect(await name(sessions)).toBe("Atlas API");
      expect((await sessions.use("test", db => db.query("SELECT source FROM playground_policy"))).rows)
        .toEqual([]);
    }
    finally {
      release();
      await sessions.close();
    }
  });

  it("keeps a published replacement active if disposal of the previous database fails", async () => {
    const open = vi.fn(openTemporaryDatabase);
    const sessions = new SessionService(open);
    try {
      await sessions.warmup("test");
      resultValue(await applyModel(sessions, "test", DEFAULT_SCHEMA_SQL, defaultSeeds));
      const previous = await open.mock.results[1].value;
      const close = vi.spyOn(previous, "close").mockRejectedValueOnce(new Error("Close failed"));
      await sessions.resetAll("test");
      expect(close).toHaveBeenCalledOnce();
      expect(await name(sessions)).toBe("Atlas API");
      await sessions.close();
      expect(close).toHaveBeenCalledTimes(2);
    }
    finally {
      await sessions.close();
    }
  });

  it("keeps replacement and reset atomic and durable", async () => {
    const storage = persistentSessions();
    try {
      const { sessions } = storage;
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      resultValue(await validateDraft(DEFAULT_SCHEMA_SQL, seeds));
      expect(await name(sessions)).toBe("Atlas API");
      resultValue(await applyModel(sessions, "test", DEFAULT_SCHEMA_SQL, seeds));
      expect(await name(sessions)).toBe("Applied");
      await expect(applyModel(sessions, "test", "COMMIT; CREATE TABLE example (code text primary key)", seeds))
        .resolves.toMatchObject({ ok: false });
      expect(await name(sessions)).toBe("Applied");
      const restarted = await storage.reload();
      expect(await name(restarted)).toBe("Applied");
      resultValue(await applyModel(restarted, "unrelated", DEFAULT_SCHEMA_SQL, seeds));
      await restarted.resetAll("test");
      expect(await name(restarted)).toBe("Atlas API");
      expect(await name(restarted, "unrelated")).toBe("Applied");
      expect(await name(await storage.reload())).toBe("Atlas API");
    }
    finally {
      await storage.close();
    }
  });
});
