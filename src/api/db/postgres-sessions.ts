import { PGlite } from "@electric-sql/pglite";
import type { ScenarioId, Identity } from "../../app/domain";
import type { Snapshots } from "./snapshots";
import { defaultSeeds } from "./default-data";
import { createPostgresCandidate, postgresDefaultSql } from "./postgres-schema";
import { introspectPostgres } from "./postgres-model";
import { generateSeeds } from "./generate-seeds";
import { validatePolicyForUsers } from "../services/policy";
import { SessionCache } from "./session-cache";

type Lock = <T>(key: string, work: () => Promise<T>) => Promise<T>;

export class PostgresSessions {
  readonly #pending = new Map<string, Promise<unknown>>();
  readonly #openDatabases = new Map<
    string,
    { db: PGlite; revision: string | undefined; cache: SessionCache }
  >();

  constructor(
    private readonly snapshots: Snapshots,
    private readonly crossWorkerLock?: Lock,
  ) {}

  #serialize<T>(session: string, work: () => Promise<T>): Promise<T> {
    const previous = this.#pending.get(session);
    const run = () =>
      this.crossWorkerLock
        ? this.crossWorkerLock(`casl-playground:pg:${session}`, work)
        : work();
    const next = previous ? previous.then(run, run) : run();
    this.#pending.set(session, next);
    void next.then(
      () => {
        if (this.#pending.get(session) === next) this.#pending.delete(session);
      },
      () => {
        if (this.#pending.get(session) === next) this.#pending.delete(session);
      },
    );
    return next;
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
        `IndexedDB could not save the snapshot. ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }

  async #open(snapshot: Uint8Array) {
    return PGlite.create({ loadDataDir: new Blob([new Uint8Array(snapshot)]) });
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

  use<T>(
    session: string,
    work: (db: PGlite, commit: () => void, cache: SessionCache) => Promise<T>,
  ) {
    return this.#serialize(session, async () => {
      const key = this.#key(session);
      const cached = await this.#load(key);
      const db = cached?.db
        ?? await createPostgresCandidate(postgresDefaultSql, defaultSeeds);
      const cache = cached?.cache ?? new SessionCache();
      let changed = false;
      try {
        const result = await work(db, () => {
          changed = true;
        }, cache);
        if (changed || !cached) await this.#replace(key, db, cache);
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
    return this.#serialize(session, async () => {
      const candidate = await createPostgresCandidate(sql, seeds);
      let retained = false;
      try {
        const model = await introspectPostgres(candidate);
        const users = await candidate.query<Identity>(
          "SELECT id, name, role, \"tenantId\" FROM users",
        );
        if (
          !users.rows.length
          || users.rows.some(
            user =>
              !/^[a-zA-Z0-9_-]{1,80}$/.test(user.id)
              || [user.name, user.role, user.tenantId].some(
                value => !value?.trim(),
              ),
          )
        )
          throw new Error(
            "Provide at least one User with usable id, name, role, and tenantId.",
          );
        const previous = await this.#load(this.#key(session));
        if (previous) {
          const policies = await previous.db.query<{ scenario_id: ScenarioId; source: string }>(
            "SELECT scenario_id, source FROM playground_policy",
          );
          for (const { scenario_id, source } of policies.rows) {
            try {
              await validatePolicyForUsers(source, scenario_id, users.rows, model, candidate);
            }
            catch (error) {
              throw new Error(
                `Saved authorization policy for ${scenario_id} is incompatible: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
              );
            }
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
    const candidate = await createPostgresCandidate(sql, {});
    try {
      const model = await introspectPostgres(candidate);
      const seeds = generateSeeds(model);
      const users = model.entities.find(entity => entity.table === "users")!;
      for (const user of seeds.users)
        for (const field of ["role", "tenantId"]) {
          const labels = users.columns.find(
            column => column.name === field,
          )?.enumValues;
          if (labels?.length && !labels.includes(String(user[field])))
            user[field] = labels[0];
        }
      const trial = await createPostgresCandidate(sql, seeds);
      await trial.close();
      return seeds;
    }
    finally {
      await candidate.close();
    }
  }

  resetAll(session: string) {
    return this.#serialize(session, async () => {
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
