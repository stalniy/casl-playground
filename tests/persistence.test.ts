import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { openTemporaryDatabase } from "../src/api/infra/db/createDbAdapter";
import { SessionService } from "../src/api/app/services/SessionService";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { persistentSessions } from "./persistent-sessions";

const name = (sessions: SessionService, session = "test") => sessions.use(session, async ({ db }) =>
  (await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name);

describe("Session persistence", () => {
  it("rolls back failed requests, enforces foreign keys and persists committed changes", async () => {
    const storage = persistentSessions();
    const { sessions } = storage;
    try {
      expect(await name(sessions)).toBe("Atlas API");
      await expect(sessions.use("test", async ({ db }) => {
        await db.query("UPDATE projects SET name = 'Unsaved change' WHERE id = 'atlas'");
        throw new Error("Request failed");
      })).rejects.toThrow("Request failed");
      expect(await name(sessions)).toBe("Atlas API");
      await expect(sessions.use("test", ({ db }) => db.query("DELETE FROM workspaces WHERE id = 'platform'")))
        .rejects.toThrow("foreign key");
      await sessions.use("test", ({ db }) => db.query("UPDATE projects SET name = 'Durable change' WHERE id = 'atlas'"));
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
      const first = sessions.use("test", async ({ db }) => {
        await db.query("INSERT INTO workspaces VALUES ('first', 'first', 'tenant-1')");
        started();
        await paused;
      });
      const second = sessions.use("test", async ({ db }) => {
        expect((await db.query("SELECT id FROM workspaces WHERE id = 'first'")).rows).toEqual([{ id: "first" }]);
        await db.query("INSERT INTO workspaces VALUES ('second', 'second', 'tenant-1')");
      });
      await inserting;
      release();
      await Promise.all([warmup, first, second]);
      expect(open).toHaveBeenCalledTimes(1);
      const rows = await sessions.use("test", ({ db }) => db.query("SELECT id FROM workspaces WHERE id IN ('first', 'second') ORDER BY id"));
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

  it("rebuilds the existing database between requests and preserves saved policies", async () => {
    const open = vi.fn(openTemporaryDatabase);
    const sessions = new SessionService(open);
    let release!: () => void;
    let started!: () => void;
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writing = new Promise<void>((resolve) => {
      started = resolve;
    });
    try {
      expect(await name(sessions)).toBe("Atlas API");
      const previous = sessions.use("test", async ({ db }) => {
        await db.exec("CREATE SCHEMA obsolete; CREATE TABLE obsolete.notes (body TEXT)");
        await db.query("INSERT INTO playground_policy VALUES ('abac', 'saved before application')");
        started();
        await paused;
      });
      await writing;
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      const applied = sessions.useResult("test", ({ entitySchemaService }) =>
        entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, seeds));
      const read = name(sessions);
      release();
      await previous;
      resultValue(await applied);
      expect(await read).toBe("Applied");
      expect(open).toHaveBeenCalledTimes(1);
      expect((await sessions.use("test", ({ db }) => db.query("SELECT source FROM playground_policy"))).rows)
        .toEqual([{ source: "saved before application" }]);
      expect((await sessions.use("test", ({ db }) => db.query("SELECT to_regnamespace('obsolete') AS schema"))).rows)
        .toEqual([{ schema: null }]);
      resultValue(await sessions.useResult("test", ({ entitySchemaService }) =>
        entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false)));
      expect(open).toHaveBeenCalledTimes(1);
      expect(await name(sessions)).toBe("Atlas API");
      expect((await sessions.use("test", ({ db }) => db.query("SELECT source FROM playground_policy"))).rows)
        .toEqual([]);
    }
    finally {
      release();
      await sessions.close();
    }
  });

  it("reopens previously published databases and applies changes in place", async () => {
    const storage = persistentSessions();
    try {
      await storage.sessions.use("test", ({ db }) => db.exec(`
        ALTER TABLE playground_entity_schema RENAME TO playground_model;
        ALTER TABLE playground_model ADD COLUMN active_database TEXT;
        UPDATE playground_model SET active_database = 'test.saved';
      `));
      await storage.sessions.use("test.saved", ({ db }) =>
        db.exec(`
          UPDATE projects SET name = 'Saved edit' WHERE id = 'atlas';
          ALTER TABLE playground_entity_schema RENAME TO playground_model;
        `));
      const sessions = await storage.reload();
      expect(await name(sessions)).toBe("Saved edit");

      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      resultValue(await sessions.useResult("test", ({ entitySchemaService }) =>
        entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      expect(await name(await storage.reload())).toBe("Applied");
      resultValue(await storage.sessions.useResult("test", ({ entitySchemaService }) =>
        entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false)));
      expect(await name(await storage.reload())).toBe("Atlas API");
    }
    finally {
      await storage.close();
    }
  });

  it("migrates existing entity schema metadata and preserves records and policies", async () => {
    await using storage = persistentSessions();
    const seeds = {
      ...defaultSeeds,
      projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
    };
    const sql = `${DEFAULT_SCHEMA_SQL}\nCREATE TABLE notes (code text primary key);`;
    resultValue(await storage.sessions.useResult("test", ({ entitySchemaService }) =>
      entitySchemaService.applySchema(sql, seeds)));
    await storage.sessions.use("test", ({ db }) => db.exec(`
      INSERT INTO notes VALUES ('saved');
      INSERT INTO playground_policy VALUES ('abac', 'saved policy');
      ALTER TABLE playground_entity_schema RENAME TO playground_model;
    `));

    const sessions = await storage.reload();
    expect(await sessions.use("test", ({ entitySchemaRepository }) =>
      entitySchemaRepository.getEntitySchemaMetadata()))
      .toEqual({ sql, seeds: JSON.stringify(seeds) });
    expect(await name(sessions)).toBe("Applied");
    expect((await sessions.use("test", ({ db }) => db.query("SELECT code FROM notes"))).rows)
      .toEqual([{ code: "saved" }]);
    expect((await sessions.use("test", ({ db }) => db.query("SELECT source FROM playground_policy"))).rows)
      .toEqual([{ source: "saved policy" }]);
    expect((await sessions.use("test", ({ db }) => db.query("SELECT to_regclass('public.playground_model') AS legacy"))).rows)
      .toEqual([{ legacy: null }]);
    expect(await name(await storage.reload())).toBe("Applied");
  });

  it("keeps replacement and reset atomic and durable", async () => {
    const storage = persistentSessions();
    try {
      const { sessions } = storage;
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      resultValue(await sessions.use("test", ({ entitySchemaService }) =>
        entitySchemaService.validateDraft(DEFAULT_SCHEMA_SQL, seeds)));
      expect(await name(sessions)).toBe("Atlas API");
      resultValue(await sessions.useResult("test", ({ entitySchemaService }) =>
        entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      expect(await name(sessions)).toBe("Applied");
      await expect(sessions.useResult("test", ({ entitySchemaService }) =>
        entitySchemaService.applySchema("COMMIT; CREATE TABLE example (code text primary key)", seeds)))
        .resolves.toMatchObject({ ok: false });
      expect(await name(sessions)).toBe("Applied");
      const restarted = await storage.reload();
      expect(await name(restarted)).toBe("Applied");
      resultValue(await restarted.useResult("unrelated", ({ entitySchemaService }) =>
        entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      resultValue(await restarted.useResult("test", ({ entitySchemaService }) =>
        entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false)));
      expect(await name(restarted)).toBe("Atlas API");
      expect(await name(restarted, "unrelated")).toBe("Applied");
      expect(await name(await storage.reload())).toBe("Atlas API");
    }
    finally {
      await storage.close();
    }
  });
});
