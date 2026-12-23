import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import { HTTPException } from "hono/http-exception";
import type { ExecutionTrace, SqlTrace } from "../trace";
import { Value } from "../../app/domain";

export function createDbAdapter(
  db: PGlite | Transaction,
  trace: ExecutionTrace,
  database?: PGlite,
) {
  async function query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ) {
    const entry: SqlTrace = { sql, params: params as Value[] };
    trace.sql.push(entry);
    trace.steps.push({ kind: "sql", statement: entry });
    try {
      return await db.query<T>(sql, params);
    }
    catch (error) {
      entry.error = String(error);
      throw error;
    }
  }

  return {
    query,
    async transaction<T>(work: () => Promise<T>) {
      if ("rollback" in db) return work();
      await query("BEGIN");
      try {
        const result = await work();
        await query("COMMIT");
        return result;
      }
      catch (error) {
        await query("ROLLBACK");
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
}

export async function databaseMutation<T>(work: () => Promise<T>) {
  try {
    return await work();
  }
  catch (error) {
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(400, {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export type DbAdapter = ReturnType<typeof createDbAdapter>;
