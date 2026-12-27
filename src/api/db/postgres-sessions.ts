import { PGlite, type Transaction } from "@electric-sql/pglite";
import { defaultSeeds } from "../services/seeds/default-data";
import { initializePostgresDb, postgresDefaultSql } from "./postgres-schema";
import { replaceModel, validateDraft } from "../services/model";
import { SessionCache } from "../services/session-cache";
import { openDatabase } from "./createDbAdapter";
import type { DomainError, Result } from "../result";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "./input-error";

interface Session {
  db: PGlite;
  cache: SessionCache;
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

  async #open(session: string): Promise<Session> {
    const db = await this.#openDb(session, (persisted) => {
      if (persisted) this.#failedPersistence.delete(session);
      else this.#failedPersistence.add(session);
    });
    try {
      await db.transaction(async (tx) => {
        const { rows } = await tx.query<{ initialized: boolean }>(
          "SELECT to_regclass('public.playground_model') IS NOT NULL AS initialized",
        );
        if (!rows[0].initialized) {
          const initialized = await initializePostgresDb(tx, postgresDefaultSql, defaultSeeds);
          if (!initialized.ok) throw new Error(initialized.error.message);
        }
      });
      await db.syncToFs();
      return { db, cache: new SessionCache() };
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

  async use<T>(
    session: string,
    work: (tx: Transaction, cache: SessionCache, db: PGlite) => Promise<T>,
  ) {
    const current = await this.#get(session);
    try {
      let rolledBack = false;
      const result = await current.db.transaction(async (tx) => {
        try {
          const result = await work(tx, current.cache, current.db);
          rolledBack = tx.closed;
          return result;
        }
        catch (error) {
          current.cache.clear();
          throw error;
        }
      });
      if (!rolledBack) await current.db.syncToFs();
      return result;
    }
    catch (error) {
      current.cache.clear();
      throw error;
    }
  }

  async useResult<T>(
    session: string,
    work: (tx: Transaction, cache: SessionCache, db: PGlite) => Promise<Result<T, DomainError>>,
  ): Promise<Result<T, DomainError>> {
    let readyToCommit = false;
    try {
      return await this.use(session, async (tx, cache, database) => {
        const result = await work(tx, cache, database);
        if (!result.ok) {
          cache.clear();
          await tx.rollback();
        }
        readyToCommit = result.ok;
        return result;
      });
    }
    catch (error) {
      if (readyToCommit) {
        return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.constraintViolation);
      }
      throw error;
    }
  }

  persistenceFailed(session: string) {
    return this.#failedPersistence.has(session);
  }

  async apply(
    session: string,
    sql: string,
    seeds: Record<string, Record<string, unknown>[]>,
    save = true,
  ) {
    if (!save) return validateDraft(sql, seeds);
    return this.useResult(session, async (tx, cache) => {
      const model = await replaceModel(tx, sql, seeds, true);
      cache.clear();
      return model;
    });
  }

  async resetAll(session: string) {
    await this.use(session, async (tx, cache) => {
      const model = await replaceModel(tx, postgresDefaultSql, defaultSeeds, false);
      if (!model.ok) throw new Error(model.error.message);
      cache.clear();
    });
  }

  async close() {
    const sessions = await Promise.all(this.#openDatabases.values());
    await Promise.all(sessions.map(({ db }) => db.close()));
    this.#openDatabases.clear();
    this.#failedPersistence.clear();
  }
}
