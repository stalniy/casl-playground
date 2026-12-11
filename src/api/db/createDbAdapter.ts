import type { Database, SqlValue } from "sql.js";
import type { SqlTrace } from "../trace";

export function createDbAdapter(
  db: Database,
  trace: SqlTrace[],
  observe?: (statement: SqlTrace) => void,
) {
  function begin(sql: string, params: SqlValue[]) {
    const statement: SqlTrace = { sql, params };
    trace.push(statement);
    observe?.(statement);
    return statement;
  }

  return {
    findAll<T>(sql: string, params: SqlValue[] = []): T[] {
      const entry = begin(sql, params);
      try {
        const statement = db.prepare(sql, params);
        try {
          const rows: T[] = [];
          while (statement.step()) rows.push(statement.getAsObject() as T);
          entry.rows = rows.length;
          if (observe) entry.sample = rows.slice(0, 20);
          return rows;
        }
        finally {
          statement.free();
        }
      }
      catch (error) {
        entry.error = String(error);
        throw error;
      }
    },
    run(sql: string, params: SqlValue[] = [], count = true) {
      const entry = begin(sql, params);
      try {
        db.run(sql, params);
        if (count) entry.affected = db.getRowsModified();
        return entry.affected ?? 0;
      }
      catch (error) {
        entry.error = String(error);
        throw error;
      }
    },
  };
}
