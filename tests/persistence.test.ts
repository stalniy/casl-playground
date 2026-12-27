import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PostgresSessions } from "../src/api/infrastructure/db/postgres-sessions";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import { postgresDefaultSql } from "../src/api/infrastructure/db/postgres-schema";
import { persistentSessions } from "./persistent-sessions";

const name = (sessions: PostgresSessions, session = "test") => sessions.use(session, async tx =>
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

  it("keeps replacement and reset atomic and durable", async () => {
    const storage = persistentSessions();
    try {
      const { sessions } = storage;
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      resultValue(await sessions.apply("test", postgresDefaultSql, seeds, false));
      expect(await name(sessions)).toBe("Atlas API");
      resultValue(await sessions.apply("test", postgresDefaultSql, seeds));
      expect(await name(sessions)).toBe("Applied");
      await expect(sessions.apply("test", "COMMIT; CREATE TABLE example (code text primary key)", seeds))
        .resolves.toMatchObject({ ok: false });
      expect(await name(sessions)).toBe("Applied");
      const restarted = await storage.reload();
      expect(await name(restarted)).toBe("Applied");
      resultValue(await restarted.apply("unrelated", postgresDefaultSql, seeds));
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
