import { getTableName, is, sql, SQL } from 'drizzle-orm';
import { getTableConfig, getViewConfig, SQLiteSyncDialect, SQLiteTable, SQLiteView } from 'drizzle-orm/sqlite-core';
import type { Database } from 'sql.js';
import { quote } from './sqlite';

const dialect = new SQLiteSyncDialect();

function expression(value: SQL, table?: string) {
  const { sql: statement } = dialect.sqlToQuery(value.inlineParams());
  return table === undefined ? statement : statement.replaceAll(`${quote(table)}.`, '');
}

function constraint(name: string | undefined, declaration: string) {
  return name ? `CONSTRAINT ${quote(name)} ${declaration}` : declaration;
}

export function createDrizzleSchema(db: Database, models: unknown[]) {
  const indexes: string[] = [];
  for (const model of models) {
    if (is(model, SQLiteView)) {
      const view = getViewConfig(model);
      if (view.isExisting || !view.query) throw new Error(`The existing view ${view.name} needs a SQLite migration.`);
      db.run(`CREATE VIEW ${quote(view.name)} AS ${expression(view.query)}`);
      continue;
    }
    if (!is(model, SQLiteTable)) throw new Error('Declare a Drizzle SQLite table or view for each model.');
    const { name, columns, primaryKeys, foreignKeys, checks, uniqueConstraints, indexes: tableIndexes } = getTableConfig(model);
    const declarations = columns.map(column => {
      const parts = [quote(column.name), column.getSQLType()];
      if (column.primary) {
        parts.push('PRIMARY KEY');
        if ('autoIncrement' in column && column.autoIncrement) parts.push('AUTOINCREMENT');
      }
      if (column.notNull) parts.push('NOT NULL');
      if (column.isUnique) parts.push(constraint(column.uniqueName, 'UNIQUE'));
      if (column.default !== undefined) {
        const value = column.default;
        const statement = is(value, SQL) ? `(${expression(value)})` : expression(sql`${sql.param(value, column)}`);
        parts.push(`DEFAULT ${statement}`);
      }
      if (column.generated) {
        const { as, mode } = column.generated;
        const value: unknown = typeof as === 'function' ? as() : as;
        parts.push(`GENERATED ALWAYS AS (${is(value, SQL) ? expression(value, name) : String(value)}) ${mode ?? 'virtual'}`);
      }
      return parts.join(' ');
    });
    const names = (fields: { name: string }[]) => fields.map(field => quote(field.name)).join(', ');
    for (const key of primaryKeys) declarations.push(constraint(key.getName(), `PRIMARY KEY (${names(key.columns)})`));
    for (const key of uniqueConstraints) declarations.push(constraint(key.getName(), `UNIQUE (${names(key.columns)})`));
    for (const key of foreignKeys) {
      const { columns, foreignTable, foreignColumns } = key.reference();
      const update = key.onUpdate ? ` ON UPDATE ${key.onUpdate}` : '';
      const remove = key.onDelete ? ` ON DELETE ${key.onDelete}` : '';
      declarations.push(constraint(key.getName(),
        `FOREIGN KEY (${names(columns)}) REFERENCES ${quote(getTableName(foreignTable))} (${names(foreignColumns)})${update}${remove}`));
    }
    for (const check of checks) declarations.push(constraint(check.name, `CHECK (${expression(check.value, name)})`));
    db.run(`CREATE TABLE ${quote(name)} (${declarations.join(', ')})`);
    for (const { config } of tableIndexes) {
      const keys = config.columns.map(column => is(column, SQL) ? expression(column, name) : quote(column.name));
      const where = config.where ? ` WHERE ${expression(config.where, name)}` : '';
      indexes.push(`CREATE ${config.unique ? 'UNIQUE ' : ''}INDEX ${quote(config.name)} ON ${quote(name)} (${keys.join(', ')})${where}`);
    }
  }
  for (const index of indexes) db.run(index);
}
