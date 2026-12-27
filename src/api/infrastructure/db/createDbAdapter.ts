import { PGlite, type Results, type Transaction } from "@electric-sql/pglite";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import type { ExecutionTrace, SqlTrace } from "../../application/trace";
import { Value } from "../../../app/domain";
import type { DomainError, Result } from "../../domain/result";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "./input-error";

export function createDbAdapter(
  db: PGlite | Transaction,
  trace: ExecutionTrace,
): DbAdapter {
  function traceQuery(sql: string, params: unknown[] = []) {
    const entry: SqlTrace = { sql, params: params as Value[] };
    trace.sql.push(entry);
    trace.steps.push({ kind: "sql", statement: entry });
    return entry;
  }

  async function query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ) {
    const entry = traceQuery(sql, params);
    try {
      return await db.query<T>(sql, params);
    }
    catch (error) {
      entry.error = String(error);
      throw error;
    }
  }

  const adapter: DbAdapter = {
    query,
    async transaction<T>(work: (adapter: DbAdapter) => Promise<Result<T, DomainError>>) {
      if ("rollback" in db) return work(adapter);
      let result: Result<T, DomainError>;
      let readyToCommit = false;
      try {
        result = await db.transaction(async (tx) => {
          traceQuery("BEGIN");
          const result = await work(createDbAdapter(tx, trace));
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
      if ("rollback" in db) throw new Error("Cannot dump a database inside a transaction.");
      const path = (await query<{ search_path: string }>("SHOW search_path")).rows[0].search_path;
      const settings = (await query<{ name: string; setting: string }>(
        "SELECT name, setting FROM pg_settings WHERE source = 'session'",
      )).rows;
      try {
        const dumpFile = await pgDump({ pg: db });
        const sql = await dumpFile.text();
        return `${sql}\nSELECT pg_catalog.set_config('search_path', '${path.replaceAll("'", "''")}', false);\n`;
      }
      finally {
        if (db.isInTransaction()) await db.exec("ROLLBACK");
        await db.exec("RESET ALL");
        for (const { name, setting } of settings)
          await db.query("SELECT pg_catalog.set_config($1, $2, false)", [name, setting]);
      }
    },
  };
  return adapter;
}

export interface DbAdapter {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<Results<T>>;
  transaction<T>(
    work: (adapter: DbAdapter) => Promise<Result<T, DomainError>>,
  ): Promise<Result<T, DomainError>>;
  dump(): Promise<string>;
}

export async function openDatabase(
  session: string,
  reportPersistence: (persisted: boolean) => void,
): Promise<PGlite> {
  const dataDir = `idb://casl-playground-${session}`;
  let db: PGlite;
  try {
    db = await PGlite.create(dataDir);
  }
  catch (error) {
    console.warn("Could not open IndexedDB persistence", error);
    reportPersistence(false);
    return PGlite.create();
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
  return db;
}
