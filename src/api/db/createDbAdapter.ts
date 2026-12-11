import { EvaluationError } from "../../auth/evaluation";
import type { PGlite } from "@electric-sql/pglite";
import { HTTPException } from "hono/http-exception";
import type { ExecutionTrace, SqlTrace } from "../trace";
import type { Value } from "./model";

export function createDbAdapter(db: PGlite, trace: ExecutionTrace) {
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

  async function transaction<T>(work: () => Promise<T>) {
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
  }

  return { query, transaction };
}

export async function databaseMutation<T>(work: () => Promise<T>) {
  try {
    return await work();
  }
  catch (error) {
    if (error instanceof HTTPException || error instanceof EvaluationError) throw error;
    throw new HTTPException(400, {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export type DbAdapter = ReturnType<typeof createDbAdapter>;
