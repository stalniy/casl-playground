import type { Database, SqlJsStatic } from "sql.js";
import type { Scenario } from "../../scenarios";
import { enableForeignKeys, ensureAbilitySchema, exportDatabase, schemaVersion } from "./schema";
import { createData, defaultSeeds, defaultSql } from "./default-data";
import { introspect, userSql } from "./model";
import { generateSeeds } from "./generate-seeds";
import { validatePolicyForUsers } from "../services/policy";
import type { Identity } from "../../app/domain";
import type { Snapshots } from "./snapshots";

type Lock = <T>(key: string, work: () => Promise<T>) => Promise<T>;

export class DatabaseSessions {
  readonly #pending = new Map<string, Promise<unknown>>();

  constructor(
    private readonly sqlite: () => Promise<SqlJsStatic>,
    private readonly snapshots: Snapshots,
    private readonly crossWorkerLock?: Lock,
  ) {}

  #serialize<T>(session: string, work: () => Promise<T>): Promise<T> {
    const previous = this.#pending.get(session);
    const run = () =>
      this.crossWorkerLock ? this.crossWorkerLock(`casl-playground:${session}`, work) : work();
    const next = previous ? previous.then(run, run) : run();
    this.#pending.set(session, next);
    const release = () => {
      if (this.#pending.get(session) === next) this.#pending.delete(session);
    };
    void next.then(release, release);
    return next;
  }

  #key(session: string, scenario: Scenario) {
    return `${session}/v${schemaVersion}/${scenario.id}`;
  }

  async #persist(key: string, db: Database) {
    const bytes = exportDatabase(db);
    try {
      await this.snapshots.write(key, bytes);
    }
    catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`IndexedDB could not save the snapshot. ${reason}`, { cause: error });
    }
  }

  #seed(sqlite: SqlJsStatic) {
    const db = new sqlite.Database();
    try {
      enableForeignKeys(db);
      createData(db, defaultSql, defaultSeeds);
      ensureAbilitySchema(db);
      return db;
    }
    catch (error) {
      db.close();
      throw error;
    }
  }

  #upgrade(sqlite: SqlJsStatic, snapshot: Uint8Array, scenario: Scenario) {
    const old = new sqlite.Database(snapshot);
    const db = new sqlite.Database();
    try {
      const read = (sql: string) => {
        const statement = old.prepare(sql);
        try {
          const rows: Record<string, unknown>[] = [];
          while (statement.step()) rows.push(statement.getAsObject());
          return rows;
        }
        finally {
          statement.free();
        }
      };
      const legacySeeds = {
        users: read("SELECT id, name, role, tenantId FROM users"),
        workspaces: read("SELECT id, name, tenantId FROM workspaces"),
        projects: read("SELECT id, name, tenantId, workspaceId, status FROM projects"),
        project_memberships: read("SELECT projectId, userId, role FROM project_memberships"),
        workspace_memberships: read("SELECT workspaceId, userId FROM workspace_members"),
      };
      createData(db, defaultSql, legacySeeds);
      ensureAbilitySchema(db);
      const source = old.exec("SELECT name FROM sqlite_master WHERE name = 'playground_policy'")
        .length
        ? old.exec("SELECT source FROM playground_policy WHERE id = 1")[0]?.values[0]?.[0]
        : undefined;
      if (typeof source === "string" && !/projectAdminIds|workspaceMemberIds/.test(source)) {
        const model = introspect(db);
        const users = legacySeeds.users as unknown as Identity[];
        if (validatePolicyForUsers(source, scenario.id, users, model, db).ok) {
          db.run("INSERT INTO playground_policy VALUES (1, ?)", [source]);
        }
      }
      return db;
    }
    catch (error) {
      db.close();
      throw error;
    }
    finally {
      old.close();
    }
  }

  use<T>(session: string, scenario: Scenario, work: (db: Database, commit: () => void) => T) {
    return this.#serialize(session, async () => {
      const sqlite = await this.sqlite();
      const key = this.#key(session, scenario);
      const snapshot
        = (await this.snapshots.read(key))
          ?? (await this.snapshots.read(`${session}/v2/${scenario.id}`))
          ?? (await this.snapshots.read(`${session}/v1/${scenario.id}`));
      let db = snapshot ? new sqlite.Database(snapshot) : this.#seed(sqlite);
      let upgraded = false;
      if (
        snapshot
        && !db.exec("SELECT name FROM sqlite_master WHERE name = 'playground_model'").length
      ) {
        db.close();
        db = this.#upgrade(sqlite, snapshot, scenario);
        upgraded = true;
      }
      let changed = false;
      try {
        enableForeignKeys(db);
        if (snapshot) ensureAbilitySchema(db);
        const result = work(db, () => {
          changed = true;
        });
        if (changed || !snapshot || upgraded) await this.#persist(key, db);
        return result;
      }
      finally {
        db.close();
      }
    });
  }

  reset(session: string, scenario: Scenario) {
    return this.#serialize(session, async () => {
      const db = this.#seed(await this.sqlite());
      try {
        await this.#persist(this.#key(session, scenario), db);
      }
      finally {
        db.close();
      }
    });
  }

  apply(
    session: string,
    scenario: Scenario,
    sql: string,
    seeds: Record<string, Record<string, unknown>[]>,
    save = true,
  ) {
    return this.#serialize(session, async () => {
      const sqlite = await this.sqlite();
      const candidate = new sqlite.Database();
      try {
        createData(candidate, sql, seeds);
        const model = introspect(candidate);
        const users = candidate.exec("SELECT id, name, role, tenantId FROM users")[0]?.values ?? [];
        if (
          !users.length
          || users.some(
            row =>
              row.some(value => typeof value !== "string" || !value.trim())
              || !/^[a-zA-Z0-9_-]{1,80}$/.test(String(row[0])),
          )
        ) {
          throw new Error("Provide at least one User with usable id, name, role, and tenantId.");
        }
        ensureAbilitySchema(candidate);
        const current = await this.snapshots.read(this.#key(session, scenario));
        if (current) {
          const previous = new sqlite.Database(current);
          try {
            const source = previous.exec("SELECT source FROM playground_policy WHERE id = 1")[0]
              ?.values[0]?.[0];
            if (typeof source === "string") {
              const candidateUsers = users.map(([id, name, role, tenantId]) => ({
                id,
                name,
                role,
                tenantId,
              })) as Identity[];
              const validation = validatePolicyForUsers(
                source,
                scenario.id,
                candidateUsers,
                model,
                candidate,
              );
              if (!validation.ok)
                throw new Error(
                  `Saved authorization policy is incompatible: ${validation.value.message}`,
                );
              candidate.run("INSERT INTO playground_policy (id, source) VALUES (1, ?)", [source]);
            }
          }
          finally {
            previous.close();
          }
        }
        if (save) await this.#persist(this.#key(session, scenario), candidate);
        return model;
      }
      finally {
        candidate.close();
      }
    });
  }

  async generate(sql: string) {
    const sqlite = await this.sqlite();
    const db = new sqlite.Database();
    try {
      enableForeignKeys(db);
      db.run(userSql);
      db.exec(sql);
      const model = introspect(db);
      const seeds = generateSeeds(model);
      const trial = new sqlite.Database();
      try {
        createData(trial, sql, seeds);
        introspect(trial);
      }
      finally {
        trial.close();
      }
      return seeds;
    }
    finally {
      db.close();
    }
  }

  resetAll(session: string) {
    return this.#serialize(session, () => this.snapshots.clear(`${session}/`));
  }
}
