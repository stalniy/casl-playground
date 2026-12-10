import type { Database, SqlJsStatic } from 'sql.js';
import type { Scenario } from '../../scenarios';
import { enableForeignKeys, ensureAbilitySchema, exportDatabase, initializeDatabase, migrateLegacyDatabase, schemaVersion } from './schema';
import type { Snapshots } from './snapshots';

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
    const run = () => this.crossWorkerLock ? this.crossWorkerLock(`casl-playground:${session}`, work) : work();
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
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`IndexedDB could not save the snapshot. ${reason}`, { cause: error });
    }
  }

  #seed(sqlite: SqlJsStatic, scenario: Scenario) {
    const db = new sqlite.Database();
    try {
      enableForeignKeys(db);
      initializeDatabase(db, scenario.seed);
      ensureAbilitySchema(db);
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  use<T>(session: string, scenario: Scenario, work: (db: Database, commit: () => void) => T) {
    return this.#serialize(session, async () => {
      const sqlite = await this.sqlite();
      const key = this.#key(session, scenario);
      let snapshot = await this.snapshots.read(key);
      const legacy = !snapshot && schemaVersion === 2 ? await this.snapshots.read(`${session}/v1/${scenario.id}`) : undefined;
      snapshot ??= legacy;
      const db = snapshot ? new sqlite.Database(snapshot) : this.#seed(sqlite, scenario);
      let changed = false;
      try {
        enableForeignKeys(db);
        if (legacy) migrateLegacyDatabase(db, scenario.id);
        else if (snapshot) ensureAbilitySchema(db);
        const result = work(db, () => { changed = true; });
        if (changed || !snapshot || legacy) await this.#persist(key, db);
        return result;
      } finally {
        db.close();
      }
    });
  }

  reset(session: string, scenario: Scenario) {
    return this.#serialize(session, async () => {
      const db = this.#seed(await this.sqlite(), scenario);
      try {
        await this.#persist(this.#key(session, scenario), db);
      } finally {
        db.close();
      }
    });
  }

  resetAll(session: string) {
    return this.#serialize(session, () => this.snapshots.clear(`${session}/`));
  }
}
