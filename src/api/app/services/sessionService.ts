import { success, type DomainError, type Result } from "../../domain/result";
import { openDatabase, type DbAdapter, type DbConnection } from "../../infra/db/createDbAdapter";
import { EntitySchemaRepository } from "../../infra/repositories/EntitySchemaRepository";
import { DEFAULT_SCHEMA_SQL } from "../../infra/seeds/defaultEntitySchema";
import { defaultSeeds } from "../../infra/seeds/defaultSeeds";
import { scenarios } from "../../../app/scenarios";
import { SessionStore } from "../../infra/SessionStore";
import type { SessionStoreValues } from "../SessionStoreValues";
import { EntitySchemaService } from "./EntitySchemaService";

export interface SessionServices {
  db: DbAdapter;
  store: SessionStore<SessionStoreValues>;
  entitySchemaRepository: EntitySchemaRepository;
  entitySchemaService: EntitySchemaService;
  sessionService: SessionService;
}

type SessionWork<T> = (services: SessionServices) => Promise<Result<T, DomainError>>;
type OpenSession = Omit<SessionServices, "entitySchemaService"> & { db: DbConnection };

export class SessionService {
  readonly #openDatabases = new Map<string, Promise<OpenSession>>();
  readonly #failedPersistence = new Set<string>();
  readonly #operations = new Set<Promise<unknown>>();
  readonly #openDb: typeof openDatabase;
  #closing?: Promise<void>;

  constructor(openDb: typeof openDatabase = openDatabase) {
    this.#openDb = openDb;
  }

  async #openInitialized(id: string, reportPersistence: (persisted: boolean) => void) {
    const db = await this.#openDb(id, reportPersistence);
    try {
      const initialized = await db.transaction(async (tx) => {
        const repository = new EntitySchemaRepository(tx);
        if (await repository.schemaExists() || await repository.migrateLegacySchemaMetadata()) {
          return success(undefined);
        }
        return repository.initializeEntitySchema(DEFAULT_SCHEMA_SQL, defaultSeeds);
      });
      if (!initialized.ok) throw new Error(initialized.error.message);
      return db;
    }
    catch (error) {
      await db.close();
      throw error;
    }
  }

  async #open(id: string): Promise<OpenSession> {
    const reportPersistence = (persisted: boolean) => {
      if (persisted) this.#failedPersistence.delete(id);
      else this.#failedPersistence.add(id);
    };
    let db = await this.#openInitialized(id, reportPersistence);
    let entitySchemaRepository = new EntitySchemaRepository(db);
    try {
      const legacyId = await entitySchemaRepository.getLegacyDatabaseId();
      if (legacyId && legacyId !== id) {
        await db.close();
        db = await this.#openInitialized(legacyId, reportPersistence);
        entitySchemaRepository = new EntitySchemaRepository(db);
      }

      return {
        db,
        entitySchemaRepository,
        store: new SessionStore<SessionStoreValues>({
          policySources: scenarios.length,
          abilityFactories: scenarios.length * 3,
          entitySchemas: 1,
        }),
        sessionService: this,
      };
    }
    catch (error) {
      await db.close();
      throw error;
    }
  }

  #get(session: string) {
    if (this.#closing) throw new Error("Sessions are closing.");
    let opening = this.#openDatabases.get(session);
    if (!opening) {
      opening = this.#open(session).catch((error) => {
        this.#openDatabases.delete(session);
        this.#failedPersistence.delete(session);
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

  async use<T>(
    session: string,
    work: (services: SessionServices) => Promise<T>,
  ) {
    const result = await this.useResult(session, async services =>
      success(await work(services)));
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
    const sessionServices = await this.#get(session);
    let cachesCleared = false;
    try {
      const result = await sessionServices.db.transaction(async (tx) => {
        try {
          const entitySchemaRepository = sessionServices.entitySchemaRepository.fork(tx);
          const result = await work({
            ...sessionServices,
            db: tx,
            entitySchemaRepository,
            entitySchemaService: new EntitySchemaService(tx, sessionServices.store),
          });
          if (!result.ok) {
            sessionServices.store.clear("policySources");
            sessionServices.store.clear("entitySchemas");
            cachesCleared = true;
          }
          return result;
        }
        catch (error) {
          sessionServices.store.clear("policySources");
          sessionServices.store.clear("entitySchemas");
          throw error;
        }
      });
      if (!result.ok && !cachesCleared) {
        sessionServices.store.clear("policySources");
        sessionServices.store.clear("entitySchemas");
      }
      return result;
    }
    catch (error) {
      sessionServices.store.clear("policySources");
      sessionServices.store.clear("entitySchemas");
      throw error;
    }
  }

  persistenceFailed(session: string) {
    return this.#failedPersistence.has(session);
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
    const closed = await Promise.allSettled([...this.#openDatabases].map(async ([id, opening]) => {
      const session = await opening;
      await session.db.close();
      this.#openDatabases.delete(id);
      this.#failedPersistence.delete(id);
    }));
    const errors = closed.flatMap(result => result.status === "rejected" ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, "Could not close all session databases.");
  }
}
