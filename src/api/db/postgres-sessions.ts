import { unavailableEvaluator, EvaluationError, type EvaluateAbility } from "../../auth/evaluation";
import { PGlite } from "@electric-sql/pglite";
import type { Scenario } from "../../scenarios";
import type { Snapshots } from "./snapshots";
import { defaultSeeds } from "./default-data";
import { createPostgresCandidate, postgresDefaultSql } from "./postgres-schema";
import { introspectPostgres } from "./postgres-model";
import { generateSeeds } from "./generate-seeds";
import { validatePolicyForUsers } from "../services/policy";
import type { Identity } from "../../app/domain";

type Lock = <T>(key: string, work: () => Promise<T>) => Promise<T>;

export class PostgresSessions {
  readonly #pending = new Map<string, Promise<unknown>>();
  readonly #openDatabases = new Map<
    string,
    { db: PGlite; snapshot: Uint8Array }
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

  #key(session: string, scenario: Scenario) {
    return `${session}/postgres-v1/${scenario.id}`;
  }

  async #persist(key: string, db: PGlite) {
    try {
      const dump = await db.dumpDataDir();
      const bytes = new Uint8Array(await dump.arrayBuffer());
      await this.snapshots.write(key, bytes);
      return bytes;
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

  use<T>(
    session: string,
    scenario: Scenario,
    work: (db: PGlite, commit: () => void) => Promise<T>,
  ) {
    return this.#serialize(session, async () => {
      const key = this.#key(session, scenario);
      const snapshot = await this.snapshots.read(key);
      let cached = this.#openDatabases.get(key);
      if (
        cached
        && (!snapshot
          || snapshot.length !== cached.snapshot.length
          || snapshot.some((byte, index) => byte !== cached!.snapshot[index]))
      ) {
        await cached.db.close();
        this.#openDatabases.delete(key);
        cached = undefined;
      }
      const db
        = cached?.db
          ?? (snapshot
            ? await this.#open(snapshot)
            : await createPostgresCandidate(postgresDefaultSql, defaultSeeds));
      let changed = false;
      try {
        const result = await work(db, () => {
          changed = true;
        });
        const bytes
          = changed || !snapshot ? await this.#persist(key, db) : snapshot;
        this.#openDatabases.set(key, { db, snapshot: bytes });
        return result;
      }
      catch (error) {
        this.#openDatabases.delete(key);
        await db.close();
        throw error;
      }
    });
  }

  reset(session: string, scenario: Scenario) {
    return this.#serialize(session, async () => {
      const db = await createPostgresCandidate(
        postgresDefaultSql,
        defaultSeeds,
      );
      try {
        await this.#persist(this.#key(session, scenario), db);
      }
      finally {
        await db.close();
      }
    });
  }

  apply(
    session: string,
    scenario: Scenario,
    sql: string,
    seeds: Record<string, Record<string, unknown>[]>,
    save = true,
    evaluate: EvaluateAbility = unavailableEvaluator,
  ) {
    return this.#serialize(session, async () => {
      const candidate = await createPostgresCandidate(sql, seeds);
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
        const snapshot = await this.snapshots.read(
          this.#key(session, scenario),
        );
        if (snapshot) {
          const previous = await this.#open(snapshot);
          try {
            const source = (
              await previous.query<{ source: string }>(
                "SELECT source FROM playground_policy WHERE id = 1",
              )
            ).rows[0]?.source;
            if (source) {
              try {
                await validatePolicyForUsers(
                  source,
                  scenario.id,
                  users.rows,
                  model,
                  candidate,
                  evaluate,
                );
              }
              catch (error) {
                if (error instanceof EvaluationError) throw error;
                throw new Error(
                  `Saved authorization policy is incompatible: ${error instanceof Error ? error.message : String(error)}`,
                  { cause: error },
                );
              }
              await candidate.query(
                "INSERT INTO playground_policy VALUES (1, $1)",
                [source],
              );
            }
          }
          finally {
            await previous.close();
          }
        }
        if (save) await this.#persist(this.#key(session, scenario), candidate);
        return model;
      }
      finally {
        await candidate.close();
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
    return this.#serialize(session, () => this.snapshots.clear(`${session}/`));
  }
}
