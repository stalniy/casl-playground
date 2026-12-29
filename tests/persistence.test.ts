import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { openTemporaryDatabase } from "../src/api/infra/db/createDbAdapter";
import type { EntitySchemaSeeds } from "../src/api/infra/repositories/EntitySchemaRepository";
import { createEntitySchemaService, createPostgresDb } from "./postgres-db";
import { SessionService } from "../src/api/app/services/SessionService";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { persistentSessions } from "./persistent-sessions";
import { failure, success } from "../src/api/domain/result";
import { scenarios } from "../src/app/scenarios";

const scenarioIds = scenarios.map(({ id }) => id).sort();
const defaultPolicies = scenarioIds.map(scenario_id => ({ scenario_id, source: null }));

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
    const operations = [warmup, first, second] as const;
    try {
      const [, firstResult, secondResult] = await Promise.all([
        ...operations,
        inserting.then(release),
      ]);
      resultValue(firstResult);
      resultValue(secondResult);
      expect(open).toHaveBeenCalledTimes(1);
      const { rows } = resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query("SELECT id FROM workspaces WHERE id IN ('first', 'second') ORDER BY id"))));
      expect(rows).toEqual([{ id: "first" }, { id: "second" }]);
    }
    finally {
      release();
      await Promise.allSettled(operations);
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
    await using connection = await openTemporaryDatabase();
    const open = vi.fn(async () => connection);
    const sessions = new SessionService(open);
    const readSchema = () => sessions.useResult("test", ({ db, store }) =>
      createEntitySchemaService(db, store).get());
    let release!: () => void;
    let started!: () => void;
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writing = new Promise<void>((resolve) => {
      started = resolve;
    });
    const operations: Promise<unknown>[] = [];
    try {
      expect(await name(sessions)).toBe("Atlas API");
      const schemaService = resultValue(await sessions.useResult("test", async ({ db, store }) => {
        await createEntitySchemaService(db, store).load();
        return success(createEntitySchemaService(connection, store));
      }));
      const previous = sessions.useResult("test", async ({ db }) => {
        await db.exec("CREATE SCHEMA playground; CREATE TABLE playground.notes (body TEXT)");
        await db.getRepository("Policy").save("abac", "saved before application");
        started();
        await paused;
        return success(undefined);
      });
      operations.push(previous);
      await Promise.race([writing, previous]);
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
      };
      const sql = `${DEFAULT_SCHEMA_SQL}\nCREATE TABLE notes (code text primary key);`;
      const applied = schemaService.applySchema(sql, seeds);
      const read = readSchema();
      operations.push(applied, read);
      release();
      const [previousResult, appliedResult, appliedSchema] = await Promise.all([
        previous,
        applied,
        read,
      ]);
      resultValue(previousResult);
      resultValue(appliedResult);
      expect(resultValue(appliedSchema)).toMatchObject({
        sql,
        seeds: JSON.stringify(seeds),
        entities: expect.arrayContaining([expect.objectContaining({ name: "Note" })]),
      });
      expect(await name(sessions)).toBe("Applied");
      expect(open).toHaveBeenCalledTimes(1);
      const savedPolicies = resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query(`SELECT source FROM "casl-playground".playground_policy WHERE source IS NOT NULL`))));
      expect(savedPolicies.rows).toEqual([{ source: "saved before application" }]);
      const obsoleteSchema = resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query("SELECT to_regnamespace('playground') AS schema"))));
      expect(obsoleteSchema.rows).toEqual([{ schema: null }]);
      const reset = schemaService.applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false);
      const readAfterReset = readSchema();
      operations.push(reset, readAfterReset);
      const [resetResult, resetSchema] = await Promise.all([reset, readAfterReset]);
      resultValue(resetResult);
      const restored = resultValue(resetSchema);
      expect(restored).toMatchObject({
        sql: DEFAULT_SCHEMA_SQL,
        seeds: JSON.stringify(defaultSeeds),
      });
      expect(restored.entities.map(entity => entity.name)).not.toContain("Note");
      expect(open).toHaveBeenCalledTimes(1);
      expect(await name(sessions)).toBe("Atlas API");
      const resetPolicies = resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.query(`SELECT scenario_id, source FROM "casl-playground".playground_policy ORDER BY scenario_id`))));
      expect(resetPolicies.rows).toEqual(defaultPolicies);
    }
    finally {
      release();
      await Promise.allSettled(operations);
      await sessions.close();
    }
  });

  it.each<{ phase: string; sql: string; seeds: EntitySchemaSeeds; message: string }>([
    { phase: "rebuild", sql: "CREATE TABLE bad (", seeds: {}, message: "syntax error" },
    {
      phase: "validation",
      sql: "CREATE TABLE notes (code text primary key)",
      seeds: {},
      message: "Provide at least one User",
    },
    {
      phase: "commit",
      sql: `CREATE TABLE notes (
        code text primary key,
        author text REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED
      );`,
      seeds: { users: defaultSeeds.users, notes: [{ code: "example", author: "missing" }] },
      message: "foreign key constraint",
    },
  ])("restores the previous state after a standalone failure during $phase", async (testCase) => {
    const { sql, seeds, message } = testCase;
    await using db = resultValue(await createPostgresDb(DEFAULT_SCHEMA_SQL, defaultSeeds));
    const schemaService = createEntitySchemaService(db);
    const originalSchema = resultValue(await schemaService.get());
    await db.query("UPDATE projects SET name = 'Saved edit' WHERE id = 'atlas'");
    await db.getRepository("Policy").save("abac", "saved policy");

    await expect(schemaService.applySchema(sql, seeds, false)).resolves.toMatchObject({
      ok: false,
      error: { message: expect.stringContaining(message) },
    });

    expect(resultValue(await schemaService.get())).toEqual(originalSchema);
    expect((await db.query("SELECT name FROM projects WHERE id = 'atlas'")).rows).toEqual([{ name: "Saved edit" }]);
    expect(await db.getRepository("Policy").findSource("abac")).toBe("saved policy");
  });

  it("reopens previously published databases and applies changes in place", async () => {
    const storage = persistentSessions();
    try {
      resultValue(await storage.sessions.useResult("test", async ({ db }) => success(await db.exec(`
        ALTER TABLE "casl-playground".playground_entity_schema SET SCHEMA public;
        ALTER TABLE "casl-playground".playground_policy SET SCHEMA public;
        DROP SCHEMA "casl-playground";
        ALTER TABLE public.playground_entity_schema ADD COLUMN active_database TEXT;
        UPDATE public.playground_entity_schema SET active_database = 'test.saved';
      `))));
      resultValue(await storage.sessions.useResult("test.saved", async ({ db }) =>
        success(await db.exec("UPDATE projects SET name = 'Saved edit' WHERE id = 'atlas'"))));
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

  it("preserves entity schema metadata, records, and policies when opening a legacy database", async () => {
    await using storage = persistentSessions();
    const initialized = resultValue(await storage.sessions.useResult("test", async ({ db }) =>
      success(await db.query(`SELECT scenario_id, source FROM "casl-playground".playground_policy ORDER BY scenario_id`))));
    expect(initialized.rows).toEqual(defaultPolicies);

    const seeds = {
      ...defaultSeeds,
      projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied" })),
    };
    const sql = `${DEFAULT_SCHEMA_SQL}\nCREATE TABLE notes (code text primary key);`;
    resultValue(await storage.sessions.useResult("test", ({ db, store }) =>
      createEntitySchemaService(db, store).applySchema(sql, seeds)));
    resultValue(await storage.sessions.useResult("test", async ({ db }) => success(await db.exec(`
      INSERT INTO notes VALUES ('saved');
      ALTER TABLE "casl-playground".playground_entity_schema SET SCHEMA public;
      ALTER TABLE "casl-playground".playground_policy SET SCHEMA public;
      DROP SCHEMA "casl-playground";
      UPDATE public.playground_policy SET source = 'saved policy' WHERE scenario_id = 'abac';
      DELETE FROM public.playground_policy WHERE scenario_id = 'rbac';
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
      success(await db.query<{ scenario_id: string; source: string | null }>(
        `SELECT scenario_id, source FROM "casl-playground".playground_policy ORDER BY scenario_id`,
      ))));
    expect(policies.rows.map(row => row.scenario_id)).toEqual(scenarioIds);
    expect(policies.rows.filter(row => row.source !== null)).toEqual([{ scenario_id: "abac", source: "saved policy" }]);
    const legacyTables = resultValue(await sessions.useResult("test", async ({ db }) =>
      success(await db.query(`
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename IN ('playground_entity_schema', 'playground_policy')
      `))));
    expect(legacyTables.rows).toEqual([]);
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
      resultValue(await sessions.useResult("test", async ({ db }) =>
        success(await db.getRepository("Policy").save("abac", "saved policy"))));
      resultValue(await sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      expect(await name(sessions)).toBe("Applied");
      await expect(sessions.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema("COMMIT; CREATE TABLE example (code text primary key)", seeds)))
        .resolves.toMatchObject({ ok: false });
      expect(await name(sessions)).toBe("Applied");
      const restarted = await storage.reload();
      expect(await name(restarted)).toBe("Applied");
      expect(resultValue(await restarted.useResult("test", async ({ db }) =>
        success(await db.getRepository("Policy").findSource("abac"))))).toBe("saved policy");
      resultValue(await restarted.useResult("unrelated", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      resultValue(await restarted.useResult("test", ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false)));
      expect(await name(restarted)).toBe("Atlas API");
      expect(await name(restarted, "unrelated")).toBe("Applied");
      const reopened = await storage.reload();
      expect(await name(reopened)).toBe("Atlas API");
      expect(resultValue(await reopened.useResult("test", async ({ db }) =>
        success(await db.getRepository("Policy").findSource("abac"))))).toBeNull();
    }
    finally {
      await storage.close();
    }
  });
});
