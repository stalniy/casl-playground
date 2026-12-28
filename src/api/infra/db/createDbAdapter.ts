import { PGlite, type Results, type Transaction } from "@electric-sql/pglite";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import type { ExecutionTrace, SqlTrace } from "../../app/trace";
import type { Value } from "../../../app/domain";
import type { DomainError, Result } from "../../domain/result";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "./invalidDatabaseInput";

export const quote = (value: string) => `"${value.replaceAll("\"", "\"\"")}"`;

export interface DbAdapter {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<Results<T>>;
  exec(sql: string): Promise<Results[]>;
  execScript(sql: string): Promise<Results[]>;
  transaction<T>(work: (adapter: DbAdapter) => Promise<Result<T, DomainError>>):
    Promise<Result<T, DomainError>>;
  withTrace(trace: ExecutionTrace): DbAdapter;
  dump(): Promise<string>;
}

export interface DbConnection extends DbAdapter, AsyncDisposable {
  readonly dataDir?: string;
  close(): Promise<void>;
}

export function createDbAdapter(db: PGlite, trace?: ExecutionTrace): DbConnection {
  async function close() {
    if (!db.closed) await db.close();
  }
  return {
    ...adapterFor(db, db, trace),
    dataDir: db.dataDir,
    close,
    [Symbol.asyncDispose]: close,
  };
}

function adapterFor(database: PGlite, db: PGlite | Transaction, trace?: ExecutionTrace): DbAdapter {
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
    query,
    exec,
    execScript(sql) {
      const encoded = Array.from(new TextEncoder().encode(sql), byte =>
        byte.toString(16).padStart(2, "0")).join("");
      return exec(`DO $$ BEGIN EXECUTE convert_from(decode('${encoded}', 'hex'), 'UTF8'); END $$`);
    },
    withTrace(requestTrace) {
      return adapterFor(database, db, requestTrace);
    },
    async transaction<T>(work: (adapter: DbAdapter) => Promise<Result<T, DomainError>>) {
      if ("rollback" in db) return work(adapter);
      let readyToCommit = false;
      let result: Result<T, DomainError>;
      try {
        result = await db.transaction(async (tx) => {
          traceQuery("BEGIN");
          const result = await work(adapterFor(database, tx, trace));
          if (!result.ok) await tx.rollback();
          readyToCommit = result.ok;
          return result;
        });
      }
      catch (error) {
        traceQuery("ROLLBACK");
        if (readyToCommit) {
          return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.constraintViolation);
        }
        throw error;
      }
      traceQuery(result.ok ? "COMMIT" : "ROLLBACK");
      if (result.ok) await db.syncToFs();
      return result;
    },
    async dump() {
      const path = (await query<{ search_path: string }>("SHOW search_path")).rows[0].search_path;
      const inTransaction = "rollback" in db;
      const settings = inTransaction
        ? []
        : (await query<{ name: string; setting: string }>(
            "SELECT name, setting FROM pg_settings WHERE source = 'session'",
          )).rows;
      const copy = inTransaction && await PGlite.create({
        loadDataDir: await database.dumpDataDir("none", false),
      });
      const target = copy || database;
      try {
        const dumpFile = await pgDump({ pg: target });
        const sql = await dumpFile.text();
        return `${sql}\nSELECT pg_catalog.set_config('search_path', '${path.replaceAll("'", "''")}', false);\n`;
      }
      finally {
        if (copy) {
          await copy.close();
        }
        else {
          if (target.isInTransaction()) await target.exec("ROLLBACK");
          await target.exec("RESET ALL");
          for (const { name, setting } of settings)
            await target.query("SELECT pg_catalog.set_config($1, $2, false)", [name, setting]);
        }
      }
    },
  };
  return adapter;
}

export async function openTemporaryDatabase(): Promise<DbConnection> {
  return createDbAdapter(await PGlite.create());
}

export async function openDatabase(
  session: string,
  reportPersistence: (persisted: boolean) => void,
): Promise<DbConnection> {
  const dataDir = `idb://casl-playground-${session}`;
  let db: PGlite;
  try {
    db = await PGlite.create(dataDir);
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
