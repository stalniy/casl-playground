import type { PGlite } from "@electric-sql/pglite";
import { defaultSeeds } from "../seeds/default-data";
import { initializePostgresDb, postgresDefaultSql } from "./postgres-schema";
import { initializeModel, validateDraft } from "./postgres-model";
import type { EntitySchema as EntitySchemaData, ScenarioId } from "../../../app/domain";
import type { EntitySchema } from "../../domain/EntitySchema";
import { success, type DomainError, type Result } from "../../domain/result";
import { SessionCache } from "../session-cache";
import { openDatabase } from "./createDbAdapter";

type Seeds = Record<string, Record<string, unknown>[]>;
type AppliedModel = EntitySchemaData & { sessionId: string };

interface Session {
  db: PGlite;
  cache: SessionCache;
  active: Set<Promise<unknown>>;
}

export class PostgresSessions {
  readonly #openDatabases = new Map<string, Promise<Session>>();
  readonly #failedPersistence = new Set<string>();
  readonly #openDb: typeof openDatabase;

  constructor(
    openDb: typeof openDatabase = openDatabase,
  ) {
    this.#openDb = openDb;
  }

  #database(session: string) {
    return this.#openDb(session, (persisted) => {
      if (persisted) this.#failedPersistence.delete(session);
      else this.#failedPersistence.add(session);
    });
  }

  async #open(session: string): Promise<Session> {
    const db = await this.#database(session);
    try {
      const { rows } = await db.query<{ initialized: boolean }>(
        "SELECT to_regclass('public.playground_model') IS NOT NULL AS initialized",
      );
      if (!rows[0].initialized) {
        await db.transaction(async (tx) => {
          const initialized = await initializePostgresDb(tx, postgresDefaultSql, defaultSeeds);
          if (!initialized.ok) throw new Error(initialized.error.message);
        });
        await db.syncToFs();
      }
      return { db, cache: new SessionCache(), active: new Set() };
    }
    catch (error) {
      await db.close();
      throw error;
    }
  }

  #get(session: string) {
    let opening = this.#openDatabases.get(session);
    if (!opening) {
      opening = this.#open(session).catch((error) => {
        this.#openDatabases.delete(session);
        throw error;
      });
      this.#openDatabases.set(session, opening);
    }
    return opening;
  }

  async warmup(session: string) {
    await this.#get(session);
  }

  async run<T>(
    session: string,
    work: (db: PGlite, cache: SessionCache) => Promise<T>,
  ) {
    const current = await this.#get(session);
    const result = Promise.resolve().then(() => work(current.db, current.cache));
    current.active.add(result);
    try {
      return await result;
    }
    catch (error) {
      current.cache.clear();
      throw error;
    }
    finally {
      current.active.delete(result);
    }
  }

  persistenceFailed(session: string) {
    return this.#failedPersistence.has(session);
  }

  apply(
    session: string,
    sql: string,
    seeds: Seeds,
    save: false,
  ): Promise<Result<EntitySchema, DomainError>>;
  apply(
    session: string,
    sql: string,
    seeds: Seeds,
    save?: true,
  ): Promise<Result<AppliedModel, DomainError>>;
  apply(
    session: string,
    sql: string,
    seeds: Seeds,
    save: boolean,
  ): Promise<Result<EntitySchema | AppliedModel, DomainError>>;
  async apply(
    session: string,
    sql: string,
    seeds: Seeds,
    save = true,
  ): Promise<Result<EntitySchema | AppliedModel, DomainError>> {
    if (!save) return validateDraft(sql, seeds);
    const policies = await this.run(session, async db => (await db.query<{
      scenario_id: ScenarioId;
      source: string;
    }>("SELECT scenario_id, source FROM playground_policy")).rows);
    const sessionId = crypto.randomUUID();
    const db = await this.#database(sessionId);
    let created = false;
    try {
      const model = await initializeModel(db, sql, seeds, policies);
      if (!model.ok) return model;
      const cache = new SessionCache();
      cache.entitySchema = model.value;
      this.#openDatabases.set(sessionId, Promise.resolve({
        db,
        cache,
        active: new Set(),
      }));
      created = true;
      return success({ ...model.value.toJSON(), sessionId });
    }
    finally {
      if (!created) {
        await db.close();
        this.#failedPersistence.delete(sessionId);
      }
    }
  }

  async resetAll() {
    const sessionId = crypto.randomUUID();
    await this.#get(sessionId);
    return { sessionId };
  }

  async close() {
    const sessions = await Promise.all(this.#openDatabases.values());
    await Promise.all(sessions.map(async (session) => {
      await Promise.allSettled(session.active);
      await session.db.close();
    }));
    this.#openDatabases.clear();
    this.#failedPersistence.clear();
  }
}
