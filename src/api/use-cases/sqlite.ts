import type { BindParams, Database, SqlValue } from 'sql.js';
import type { ExecutionTrace, SqlTrace } from '../trace';

export function quote(name: string) {
  return `"${name.replaceAll('"', '""')}"`;
}

export function observeSqlite(db: Database, trace: ExecutionTrace) {
  let nested = false;
  function observe<T>(sql: string, params: BindParams | undefined, run: (entry: SqlTrace) => T): T {
    const entry: SqlTrace = {
      sql, params: (Array.isArray(params) ? params : Object.values(params ?? {})) as SqlValue[],
    };
    if (!nested) {
      trace.steps.push({ kind: 'sql', statement: entry });
      trace.sql.push(entry);
    }
    try {
      return run(entry);
    } catch (error) {
      entry.error = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  const prepare = db.prepare.bind(db);
  db.prepare = (sql, params) => observe(sql, params, entry => {
    const statement = prepare(sql, params);
    entry.sql = statement.getSQL();
    if (statement.getColumnNames().length) entry.rows = 0;
    const bind = statement.bind.bind(statement);
    const step = statement.step.bind(statement);
    const get = statement.getAsObject.bind(statement);
    statement.bind = values => {
      entry.params = (Array.isArray(values) ? values : Object.values(values ?? {})) as SqlValue[];
      return bind(values);
    };
    statement.step = () => {
      try {
        const next = step();
        if (!next && entry.rows === undefined) entry.affected = db.getRowsModified();
        return next;
      } catch (error) {
        entry.error = error instanceof Error ? error.message : String(error);
        throw error;
      }
    };
    statement.getAsObject = values => {
      const row = get(values);
      entry.rows = (entry.rows ?? 0) + 1;
      entry.sample ??= [];
      if (entry.sample.length < 20) entry.sample.push(row);
      return row;
    };
    return statement;
  });

  const run = db.run.bind(db);
  db.run = (sql, params) => observe(sql, params, entry => {
    nested = true;
    try {
      const result = run(sql, params);
      entry.affected = db.getRowsModified();
      return result;
    } finally {
      nested = false;
    }
  });
  const exec = db.exec.bind(db);
  db.exec = (sql, params) => observe(sql, params, entry => {
    const result = exec(sql, params);
    if (result.length) entry.rows = result.reduce((sum, item) => sum + item.values.length, 0);
    return result;
  });
}

export function rows<T>(db: Database, sql: string, params?: SqlValue[]): T[] {
  const statement = db.prepare(sql, params);
  try {
    const result: T[] = [];
    while (statement.step()) result.push(statement.getAsObject() as T);
    return result;
  } finally {
    statement.free();
  }
}
