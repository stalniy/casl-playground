import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { openTemporaryDatabase } from "../src/api/infra/db/createDbAdapter";
import { createEntitySchemaService } from "./postgres-db";
import { SessionService } from "../src/api/app/services/SessionService";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { persistentSessions } from "./persistent-sessions";
import { failure, success } from "../src/api/domain/result";

async function name(sessions: SessionService, session = "test") {
  const { rows } = resultValue(await sessions.useResult(session, async ({ db }) =>
    success(await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'"))));
  return rows[0].name;
}

describe("Session persistence", () => {
  it("rolls back failed requests and persists committed changes", async () => {
    const storage = persistentSessions();
    const { sessions } = storage;
    try {
      expect(await name(sessions)).toBe("Atlas API");
      const rolledBack = await sessions.useResult("test", async ({ db }) => {
        await db.query("UPDATE projects SET name = 'Unsaved change' WHERE id = 'atlas'");
        return failure("invalid", "Request failed");
      });
      expect(rolledBack.ok).toBe(false);
      expect(await name(sessions)).toBe("Atlas API");
      resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query("UPDATE projects SET name = 'Durable change' WHERE id = 'atlas'"))));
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
      const first = sessions.useResult("test", async ({ db }) => {
        await db.query("INSERT INTO workspaces VALUES ('first', 'first', 'tenant-1')");
        started();
        await paused;
        return success(undefined);
      });
      const second = sessions.useResult("test", async ({ db }) => {
        expect((await db.query("SELECT id FROM workspaces WHERE id = 'first'")).rows).toEqual([{ id: "first" }]);
        await db.query("INSERT INTO workspaces VALUES ('second', 'second', 'tenant-1')");
        return success(undefined);
      });
      await inserting;
      release();
      const [, firstResult, secondResult] = await Promise.all([warmup, first, second]);
      resultValue(firstResult);
      resultValue(secondResult);
      expect(open).toHaveBeenCalledTimes(1);
      const { rows } = resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query("SELECT id FROM workspaces WHERE id IN ('first', 'second') ORDER BY id"))));
      expect(rows).toEqual([{ id: "first" }, { id: "second" }]);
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
      const previous = sessions.useResult("test", async ({ db }) => {
        await db.exec("CREATE SCHEMA obsolete; CREATE TABLE obsolete.notes (body TEXT)");
        await db.query("INSERT INTO playground_policy VALUES ('abac', 'saved before application')");
        started();
        await paused;
        return success(undefined);
      });
      await writing;
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      const applied = sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, seeds));
      const read = name(sessions);
      release();
      resultValue(await previous);
      resultValue(await applied);
      expect(await read).toBe("Applied");
      expect(open).toHaveBeenCalledTimes(1);
      const savedPolicies = resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query("SELECT source FROM playground_policy"))));
      expect(savedPolicies.rows).toEqual([{ source: "saved before application" }]);
      const obsoleteSchema = resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query("SELECT to_regnamespace('obsolete') AS schema"))));
      expect(obsoleteSchema.rows).toEqual([{ schema: null }]);
      resultValue(await sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false)));
      expect(open).toHaveBeenCalledTimes(1);
      expect(await name(sessions)).toBe("Atlas API");
      const resetPolicies = resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query("SELECT source FROM playground_policy"))));
      expect(resetPolicies.rows).toEqual([]);
    }
    finally {
      release();
      await sessions.close();
    }
  });

  it("reopens previously published databases and applies changes in place", async () => {
    const storage = persistentSessions();
    try {
      resultValue(await storage.sessions.useResult("test", async ({ db }) => success(await db.exec(`
        ALTER TABLE playground_entity_schema RENAME TO playground_model;
        ALTER TABLE playground_model ADD COLUMN active_database TEXT;
        UPDATE playground_model SET active_database = 'test.saved';
      `))));
      resultValue(await storage.sessions.useResult("test.saved", async ({ db }) =>
        success(await db.exec(`
          UPDATE projects SET name = 'Saved edit' WHERE id = 'atlas';
          ALTER TABLE playground_entity_schema RENAME TO playground_model;
        `))));
      const sessions = await storage.reload();
      expect(await name(sessions)).toBe("Saved edit");

      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      resultValue(await sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      expect(await name(await storage.reload())).toBe("Applied");
      resultValue(await storage.sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false)));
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
    resultValue(await storage.sessions.useResult("test", ({ db, store }) =>
      createEntitySchemaService(db, store).applySchema(sql, seeds)));
    resultValue(await storage.sessions.useResult("test", async ({ db }) => success(await db.exec(`
      INSERT INTO notes VALUES ('saved');
      INSERT INTO playground_policy VALUES ('abac', 'saved policy');
      ALTER TABLE playground_entity_schema RENAME TO playground_model;
    `))));

    const sessions = await storage.reload();
    const metadata = resultValue(await sessions.useResult("test", async ({ db }) =>
      success(await db.getRepository("EntitySchema").getEntitySchemaMetadata())));
    expect(metadata).toEqual({ sql, seeds: JSON.stringify(seeds) });
    expect(await name(sessions)).toBe("Applied");
    const notes = resultValue(await sessions.useResult("test", async ({ db }) =>
      success(await db.query("SELECT code FROM notes"))));
    expect(notes.rows).toEqual([{ code: "saved" }]);
    const policies = resultValue(await sessions.useResult("test", async ({ db }) =>
      success(await db.query("SELECT source FROM playground_policy"))));
    expect(policies.rows).toEqual([{ source: "saved policy" }]);
    const legacyTable = resultValue(await sessions.useResult("test", async ({ db }) =>
      success(await db.query("SELECT to_regclass('public.playground_model') AS legacy"))));
    expect(legacyTable.rows).toEqual([{ legacy: null }]);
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
      resultValue(await sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).validateSchema(DEFAULT_SCHEMA_SQL, seeds)));
      expect(await name(sessions)).toBe("Atlas API");
      resultValue(await sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      expect(await name(sessions)).toBe("Applied");
      await expect(sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema("COMMIT; CREATE TABLE example (code text primary key)", seeds)))
        .resolves.toMatchObject({ ok: false });
      expect(await name(sessions)).toBe("Applied");
      const restarted = await storage.reload();
      expect(await name(restarted)).toBe("Applied");
      resultValue(await restarted.useResult("unrelated", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      resultValue(await restarted.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false)));
      expect(await name(restarted)).toBe("Atlas API");
      expect(await name(restarted, "unrelated")).toBe("Applied");
      expect(await name(await storage.reload())).toBe("Atlas API");
    }
    finally {
      await storage.close();
    }
  });
});
