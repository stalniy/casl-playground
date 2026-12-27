import { PGlite, type Results, type Transaction } from "@electric-sql/pglite";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import type { ExecutionTrace, SqlTrace } from "../../application/trace";
import { Value } from "../../../app/domain";
import type { Result } from "../../domain/result";

export function createDbAdapter(
  db: PGlite | Transaction,
  trace: ExecutionTrace,
  database?: PGlite,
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
    async transaction<T, E>(work: (adapter: DbAdapter) => Promise<Result<T, E>>) {
      if ("rollback" in db) return work(adapter);
      try {
        const result = await db.transaction(async (tx) => {
          traceQuery("BEGIN");
          const result = await work(createDbAdapter(tx, trace, db));
          if (!result.ok) await tx.rollback();
          return result;
        });
        traceQuery(result.ok ? "COMMIT" : "ROLLBACK");
        return result;
      }
      catch (error) {
        traceQuery("ROLLBACK");
        throw error;
      }
    },
    async dump() {
      const path = (await query<{ search_path: string }>("SHOW search_path")).rows[0].search_path;
      const settings = database
        ? []
        : (await query<{ name: string; setting: string }>(
            "SELECT name, setting FROM pg_settings WHERE source = 'session'",
          )).rows;
      const copy = database && await PGlite.create({
        loadDataDir: await database.dumpDataDir("none", false),
      });
      const target = copy ?? db as PGlite;
      try {
        const dumpFile = await pgDump({ pg: target });
        const sql = await dumpFile.text();
        return `${sql}\nSELECT pg_catalog.set_config('search_path', '${path.replaceAll("'", "''")}', false);\n`;
      }
      finally {
        if (copy) await copy.close();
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

export interface DbAdapter {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<Results<T>>;
  transaction<T, E>(work: (adapter: DbAdapter) => Promise<Result<T, E>>): Promise<Result<T, E>>;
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
