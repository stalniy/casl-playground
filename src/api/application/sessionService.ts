import { defaultSeeds } from "../infrastructure/seeds/defaultSeeds";
import { DEFAULT_SCHEMA_SQL } from "../infrastructure/seeds/defaultEntitySchema";
import { EntitySchemaRepository } from "../infrastructure/repositories/EntitySchemaRepository";
import { openDatabase, type DbAdapter, type DbConnection } from "../infrastructure/db/createDbAdapter";
import { SessionCache } from "./session-cache";
import { success, type DomainError, type Result } from "../domain/result";
import { initializeModel } from "./model";

interface Session {
  id: string;
  db: DbConnection;
  cache: SessionCache;
}

interface SessionState {
  root: Session;
  current: Session;
  published: string;
  requests: Set<Promise<unknown>>;
  replacement: Promise<unknown>;
  publishing?: Promise<void>;
}

type SessionWork<T> = (db: DbAdapter, cache: SessionCache) => Promise<Result<T, DomainError>>;

export class SessionService {
  readonly #openDatabases = new Map<string, Promise<SessionState>>();
  readonly #connections = new Set<Session>();
  readonly #currentIds = new Map<string, string>();
  readonly #failedPersistence = new Set<string>();
  readonly #operations = new Set<Promise<unknown>>();
  readonly #openDb: typeof openDatabase;
  #closing?: Promise<void>;

  constructor(openDb: typeof openDatabase = openDatabase) {
    this.#openDb = openDb;
  }

  async #openConnection(id: string): Promise<Session> {
    const db = await this.#openDb(id, (persisted) => {
      if (persisted) this.#failedPersistence.delete(id);
      else this.#failedPersistence.add(id);
    });
    const session = { id, db, cache: new SessionCache() };
    this.#connections.add(session);
    return session;
  }

  async #openInitialized(id: string): Promise<Session> {
    const session = await this.#openConnection(id);
    try {
      const initialized = await session.db.transaction(async (db) => {
        const repository = new EntitySchemaRepository(db);
        if (await repository.schemaExists()) return success(undefined);
        return repository.initializeEntitySchema(DEFAULT_SCHEMA_SQL, defaultSeeds);
      });
      if (!initialized.ok) throw new Error(initialized.error.message);
      return session;
    }
    catch (error) {
      await this.#dispose(session);
      throw error;
    }
  }

  async #open(id: string): Promise<SessionState> {
    const root = await this.#openInitialized(id);
    try {
      const published = await new EntitySchemaRepository(root.db).getPublishedDatabaseId() ?? id;
      const current = published === id ? root : await this.#openInitialized(published);
      this.#currentIds.set(id, current.id);
      return { root, current, published, requests: new Set(), replacement: Promise.resolve() };
    }
    catch (error) {
      await this.#dispose(root);
      throw error;
    }
  }

  #get(session: string) {
    if (this.#closing) throw new Error("Sessions are closing.");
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

  #track<T>(operation: Promise<T>) {
    this.#operations.add(operation);
    return operation.finally(() => this.#operations.delete(operation));
  }

  async #persistPublication(state: SessionState, candidate: Session) {
    if (state.published === candidate.id || this.#failedPersistence.has(candidate.id)) return;
    const repository = new EntitySchemaRepository(state.root.db);
    const result = await repository.setPublishedDatabaseId(candidate.id);
    if (!result.ok) throw new Error(result.error.message);
    if (!this.#failedPersistence.has(state.root.id)) state.published = candidate.id;
  }

  async use<T>(
    session: string,
    work: (db: DbAdapter, cache: SessionCache) => Promise<T>,
  ) {
    const result = await this.useResult(session, async (db, cache) =>
      success(await work(db, cache)));
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  }

  useResult<T>(
    session: string,
    work: SessionWork<T>,
  ): Promise<Result<T, DomainError>> {
    return this.#track(this.#use(session, work));
  }

  async #use<T>(
    session: string,
    work: SessionWork<T>,
  ) {
    const state = await this.#get(session);
    while (state.publishing) await state.publishing;
    const current = state.current;
    const request = this.#runRequest(state, current, work);
    state.requests.add(request);
    try {
      return await request;
    }
    finally {
      state.requests.delete(request);
    }
  }

  async #runRequest<T>(
    state: SessionState,
    current: Session,
    work: SessionWork<T>,
  ) {
    const { db, cache } = current;
    let cacheCleared = false;
    try {
      const result = await db.transaction(async (tx) => {
        try {
          const result = await work(tx, cache);
          if (!result.ok) {
            cache.clear();
            cacheCleared = true;
          }
          return result;
        }
        catch (error) {
          cache.clear();
          throw error;
        }
      });
      if (result.ok) await this.#persistPublication(state, current);
      else if (!cacheCleared) cache.clear();
      return result;
    }
    catch (error) {
      cache.clear();
      throw error;
    }
  }

  persistenceFailed(session: string) {
    return this.#failedPersistence.has(session)
      || this.#failedPersistence.has(this.#currentIds.get(session) ?? session);
  }

  replace<T>(
    session: string,
    initialize: (candidate: DbAdapter) => Promise<Result<T, DomainError>>,
    beforePublish?: (candidate: DbAdapter, previous: DbAdapter) => Promise<void>,
  ) {
    return this.#track(this.#replace(session, initialize, beforePublish));
  }

  async #replace<T>(
    session: string,
    initialize: (candidate: DbAdapter) => Promise<Result<T, DomainError>>,
    beforePublish?: (candidate: DbAdapter, previous: DbAdapter) => Promise<void>,
  ) {
    const state = await this.#get(session);
    const replacement = state.replacement.then(async () => {
      const candidate = await this.#openConnection(`${session}.${crypto.randomUUID()}`);
      let release: (() => void) | undefined;
      try {
        const result = await candidate.db.transaction(async (db) => {
          const initialized = await initialize(db);
          if (!initialized.ok) return initialized;
          state.publishing = new Promise<void>((resolve) => {
            release = resolve;
          });
          await Promise.allSettled(state.requests);
          await beforePublish?.(db, state.current.db);
          return initialized;
        });
        if (!result.ok) return result;
        await this.#persistPublication(state, candidate);
        const previous = state.current;
        state.current = candidate;
        this.#currentIds.set(session, candidate.id);
        previous.cache.clear();
        if (previous !== state.root) await this.#retire(previous);
        return result;
      }
      finally {
        if (state.current !== candidate) await this.#retire(candidate);
        state.publishing = undefined;
        release?.();
      }
    });
    state.replacement = replacement.catch(() => undefined);
    return replacement;
  }

  async resetAll(session: string) {
    const result = await this.replace(session, db =>
      initializeModel(db, DEFAULT_SCHEMA_SQL, defaultSeeds));
    if (!result.ok) throw new Error(result.error.message);
  }

  async #retire(session: Session) {
    try {
      await this.#dispose(session);
    }
    catch (error) {
      console.warn("Could not close the retired session database", error);
    }
  }

  async #dispose(session: Session) {
    try {
      await session.db.close();
      this.#connections.delete(session);
    }
    finally {
      this.#failedPersistence.delete(session.id);
    }
  }

  close() {
    this.#closing ??= this.#close().finally(() => {
      this.#closing = undefined;
    });
    return this.#closing;
  }

  async #close() {
    await Promise.allSettled(this.#operations);
    await Promise.allSettled(this.#openDatabases.values());
    try {
      const closed = await Promise.allSettled([...this.#connections].map(session =>
        this.#dispose(session)));
      const errors = closed.flatMap(result => result.status === "rejected" ? [result.reason] : []);
      if (errors.length) throw new AggregateError(errors, "Could not close all session databases.");
    }
    finally {
      this.#openDatabases.clear();
      this.#currentIds.clear();
      this.#failedPersistence.clear();
    }
  }
}
