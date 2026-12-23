import { PGlite } from "@electric-sql/pglite";
import type { ScenarioId, Identity } from "../../app/domain";
import type { DbSnapshotRepository } from "../repositories/db-snapshot-repository";
import { defaultSeeds } from "../services/seeds/default-data";
import { createPostgresDb, postgresDefaultSql } from "./postgres-schema";
import { findEntitySchema } from "../repositories/entity-schema-repository";
import { generateSeeds } from "../services/seeds/generate-seeds";
import { SessionCache } from "../services/session-cache";

type Lock = <T>(key: string, work: () => Promise<T>) => Promise<T>;

export class PostgresSessions {
  readonly #pending = new Map<string, Promise<unknown>>();
  readonly #openDatabases = new Map<
    string,
    { db: PGlite; revision: string | undefined; cache: SessionCache }
  >();

  constructor(
    private readonly snapshots: DbSnapshotRepository,
    private readonly crossWorkerLock?: Lock,
  ) {}

  #lock<T>(session: string, work: () => Promise<T>): Promise<T> {
    const previous = this.#pending.get(session);
    const run = () =>
      this.crossWorkerLock
        ? this.crossWorkerLock(`casl-playground:pg:${session}`, work)
        : work();
    const next = previous ? previous.then(run, run) : run();
    this.#pending.set(session, next);
    return next.finally(() => {
      if (this.#pending.get(session) === next) {
        this.#pending.delete(session);
      }
    });
  }

  #key(session: string) {
    return `${session}/postgres-v2`;
  }

  async #persist(key: string, db: PGlite) {
    try {
      const dump = await db.dumpDataDir();
      const bytes = new Uint8Array(await dump.arrayBuffer());
      return await this.snapshots.write(key, bytes);
    }
    catch (error) {
      throw new Error(
        `IndexedDB could not save the pg database snapshot. ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }

  async #open(snapshot: Uint8Array) {
    return PGlite.create({
      loadDataDir: new Blob([new Uint8Array(snapshot)]),
    });
  }

  async #load(key: string) {
    const revision = await this.snapshots.revision(key);
    const cached = this.#openDatabases.get(key);
    if (cached && cached.revision === revision) return cached;
    if (cached) {
      this.#openDatabases.delete(key);
      await cached.db.close();
    }
    const snapshot = await this.snapshots.read(key);
    if (!snapshot) return undefined;
    const opened = { db: await this.#open(snapshot), revision, cache: new SessionCache() };
    this.#openDatabases.set(key, opened);
    return opened;
  }

  async #replace(key: string, db: PGlite, cache = new SessionCache()) {
    const revision = await this.#persist(key, db);
    const previous = this.#openDatabases.get(key);
    this.#openDatabases.set(key, { db, revision, cache });
    if (previous && previous.db !== db) await previous.db.close();
  }

  async #nextTransactionId(db: PGlite) {
    const result = await db.query<{ xid: string }>(
      "SELECT pg_catalog.pg_snapshot_xmax(pg_catalog.pg_current_snapshot())::text AS xid",
    );
    return result.rows[0].xid;
  }

  use<T>(
    session: string,
    work: (db: PGlite, cache: SessionCache) => Promise<T>,
  ) {
    return this.#lock(session, async () => {
      const key = this.#key(session);
      const cached = await this.#load(key);
      const db = cached?.db
        ?? await createPostgresDb(postgresDefaultSql, defaultSeeds);
      const cache = cached?.cache ?? new SessionCache();
      try {
        const before = cached && await this.#nextTransactionId(db);
        const result = await work(db, cache);
        if (!cached || before !== await this.#nextTransactionId(db)) {
          await this.#replace(key, db, cache);
        }
        return result;
      }
      catch (error) {
        this.#openDatabases.delete(key);
        await db.close();
        throw error;
      }
    });
  }

  apply(
    session: string,
    sql: string,
    seeds: Record<string, Record<string, unknown>[]>,
    save = true,
  ) {
    return this.#lock(session, async () => {
      const candidate = await createPostgresDb(sql, seeds);
      let retained = false;
      try {
        const model = await findEntitySchema(candidate);
        const users = await candidate.query<Identity>(
          "SELECT id, name, role, \"tenantId\" FROM users LIMIT 5",
        );
        const hasValidUsers = users.rows.length > 0
          && users.rows.some(user => !/^[a-zA-Z0-9_-]{1,80}$/.test(user.id)
            || [user.name, user.role, user.tenantId].every(value => value?.trim()));
        if (!hasValidUsers) {
          throw new Error(
            "Provide at least one User with usable id, name, role, and tenantId.",
          );
        }

        const previous = await this.#load(this.#key(session));
        if (previous) {
          const policies = await previous.db.query<{ scenario_id: ScenarioId; source: string }>(
            "SELECT scenario_id, source FROM playground_policy",
          );
          for (const { scenario_id, source } of policies.rows) {
            await candidate.query(
              "INSERT INTO playground_policy (scenario_id, source) VALUES ($1, $2)",
              [scenario_id, source],
            );
          }
        }
        if (save) {
          await this.#replace(this.#key(session), candidate);
          retained = true;
        }
        return model;
      }
      finally {
        if (!retained) await candidate.close();
      }
    });
  }

  async generate(sql: string) {
    const candidate = await createPostgresDb(sql, {});
    try {
      const schema = await findEntitySchema(candidate);
      return await generateSeeds(schema);
    }
    finally {
      await candidate.close();
    }
  }

  resetAll(session: string) {
    return this.#lock(session, async () => {
      const prefix = `${session}/`;
      await this.snapshots.clear(prefix);
      for (const [key, cached] of this.#openDatabases) {
        if (key.startsWith(prefix)) {
          this.#openDatabases.delete(key);
          await cached.db.close();
        }
      }
    });
  }
}
