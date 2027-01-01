import { PGlite, type QueryOptions, type Results, type Transaction } from "@electric-sql/pglite";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import type { ExecutionTrace, SqlTrace } from "../../app/trace.ts";
import type { Value } from "../../../app/domain.ts";
import type { Failure, Result } from "../../domain/result.ts";
import { EntityRepository } from "../repositories/EntityRepository.ts";
import { EntitySchemaRepository } from "../repositories/EntitySchemaRepository.ts";
import { PolicyRepository } from "../repositories/PolicyRepository.ts";
import { UserRepository } from "../repositories/UserRepository.ts";
import { invalidDatabaseInput, type CommitConstraintViolation } from "./invalidDatabaseInput.ts";

interface Repositories {
  Entity: EntityRepository;
  EntitySchema: EntitySchemaRepository;
  Policy: PolicyRepository;
  User: UserRepository;
}

const repositoryFactories: { [K in keyof Repositories]: (db: DbAdapter) => Repositories[K] } = {
  Entity: db => new EntityRepository(db),
  EntitySchema: db => new EntitySchemaRepository(db),
  Policy: db => new PolicyRepository(db),
  User: db => new UserRepository(db),
};

export interface DbAdapter {
  getRepository<K extends keyof Repositories>(name: K): Repositories[K];
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<Results<T>>;
  exec(sql: string): Promise<Results[]>;
  execScript(sql: string, onNotice?: QueryOptions["onNotice"]): Promise<Results[]>;
  transaction<R extends Result<unknown, unknown>>(work: (adapter: DbAdapter) => Promise<R>):
    Promise<R | Failure<CommitConstraintViolation>>;
  withTemporary<R extends Result<unknown, unknown>>(work: (adapter: DbAdapter) => Promise<R>):
    Promise<R | Failure<CommitConstraintViolation>>;
  withTrace(trace: ExecutionTrace): DbAdapter;
  dump(): Promise<Blob>;
}

export interface DbConnection extends DbAdapter, AsyncDisposable {
  readonly dataDir?: string;
  close(): Promise<void>;
}

export function createDbAdapter(
  db: PGlite,
  trace?: ExecutionTrace,
  openTemporary = openTemporaryDatabase,
): DbConnection {
  async function close() {
    if (!db.closed) await db.close();
  }
  return Object.assign(adapterFor(db, db, openTemporary, trace), {
    dataDir: db.dataDir,
    close,
    [Symbol.asyncDispose]: close,
  });
}

function adapterFor(
  database: PGlite,
  db: PGlite | Transaction,
  openTemporary: () => Promise<DbConnection>,
  trace?: ExecutionTrace,
): DbAdapter {
  const repositories: Partial<Repositories> = {};

  function traceQuery(sql: string, params: unknown[] = []) {
    if (!trace) return;
    const entry: SqlTrace = { sql, params: params as Value[] };
    trace.sql.push(entry);
    trace.steps.push({ kind: "sql", statement: entry });
    return entry;
  }

  async function execute<T>(sql: string, params: unknown[], work: () => Promise<T>) {
    const entry = traceQuery(sql, params);
    try {
      return await work();
    }
    catch (error) {
      if (entry) entry.error = String(error);
      throw error;
    }
  }

  function query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ) {
    return execute(sql, params, () => db.query<T>(sql, params));
  }

  function exec(sql: string) {
    return execute(sql, [], () => db.exec(sql));
  }

  const adapter: DbAdapter = {
    getRepository<K extends keyof Repositories>(name: K): Repositories[K] {
      return repositories[name] ??= repositoryFactories[name](adapter);
    },
    query,
    exec,
    execScript(sql, onNotice) {
      const encoded = Array.from(new TextEncoder().encode(sql), byte =>
        byte.toString(16).padStart(2, "0")).join("");
      const statement = `DO $$ BEGIN EXECUTE convert_from(decode('${encoded}', 'hex'), 'UTF8'); END $$`;
      return execute(statement, [], () => db.exec(statement, { onNotice }));
    },
    withTrace(requestTrace) {
      return adapterFor(database, db, openTemporary, requestTrace);
    },
    async withTemporary(work) {
      await using temporary = await openTemporary();
      return await temporary.transaction(work);
    },
    async transaction<R extends Result<unknown, unknown>>(
      work: (adapter: DbAdapter) => Promise<R>,
    ) {
      if ("rollback" in db) return work(adapter);
      let readyToCommit = false;
      let result: R;
      try {
        result = await db.transaction(async (tx) => {
          traceQuery("BEGIN");
          const result = await work(adapterFor(database, tx, openTemporary, trace));
          if (!result.ok) await tx.rollback();
          readyToCommit = result.ok;
          return result;
        });
      }
      catch (error) {
        traceQuery("ROLLBACK");
        if (readyToCommit) {
          return invalidDatabaseInput(error, { code: "commit_constraint_violation" });
        }
        throw error;
      }
      traceQuery(result.ok ? "COMMIT" : "ROLLBACK");
      if (result.ok) await db.syncToFs();
      return result;
    },
    async dump() {
      const transaction = "transaction" in db ? db.transaction.bind(db) : async <T>(work: (tx: Transaction) => Promise<T>) => work(db);
      const { snapshot, path } = await transaction(async (tx) => {
        const { rows: configRows } = await tx.query<{ search_path: string }>("SHOW search_path");
        const path = configRows[0].search_path;
        const snapshot = await database.dumpDataDir("none");

        return { snapshot, path };
      });
      const dbCopy = await PGlite.create({
        loadDataDir: snapshot,
      });
      try {
        const dumpFile = await pgDump({ pg: dbCopy });
        return new Blob([
          dumpFile,
          `\nSELECT pg_catalog.set_config('search_path', '${path.replaceAll("'", "''")}', false);\n`,
        ]);
      }
      finally {
        await dbCopy.close();
      }
    },
  };
  return adapter;
}

async function openTemporaryDatabase(): Promise<DbConnection> {
  return createDbAdapter(await PGlite.create());
}

export async function openDatabase(
  session: string,
  reportPersistence: (persisted: boolean) => void,
): Promise<DbConnection> {
  let db: PGlite;
  try {
    db = await PGlite.create({
      dataDir: `idb://casl-playground-${session}`,
    });
  }
  catch (error) {
    console.warn("Could not open IndexedDB persistence", error);
    reportPersistence(false);
    return openTemporaryDatabase();
  }

  const syncToFs = db.syncToFs.bind(db);
  let persisted = true;
  db.syncToFs = async () => {
    try {
      await syncToFs();
      persisted = true;
      reportPersistence(true);
    }
    catch (error) {
      if (persisted) console.warn("Could not persist the PostgreSQL database to IndexedDB", error);
      persisted = false;
      reportPersistence(false);
    }
  };
  return createDbAdapter(db);
}
