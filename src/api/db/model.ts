import type { Database, SqlValue } from "sql.js";

export interface Column {
  name: string;
  type: string;
  notNull: boolean;
  primaryKey: number;
  defaultValue: string | null;
  enumValues?: string[];
}
export interface ForeignKey {
  id: number;
  columns: string[];
  target: string;
  targetColumns: string[];
  unique: boolean;
}
export interface ArrayRelation {
  field: string;
  target: string;
  storage: string;
  ownerForeignKey: number;
  targetForeignKey?: number;
}
export interface Entity {
  name: string;
  table: string;
  sql?: string;
  columns: Column[];
  key: string[];
  rowid: boolean;
  unique?: string[][];
  checks?: string[];
  foreignKeys: ForeignKey[];
  arrayRelations?: ArrayRelation[];
}
export interface DataModel {
  entities: Entity[];
}

export const userSql = `
-- built-in users table is read-only.
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  tenantId TEXT NOT NULL
)
-- end of readonly definition

`.trimLeft();
const quote = (value: string) => `"${value.replaceAll("\"", "\"\"")}"`;
export { quote };
const query = <T>(db: Database, sql: string): T[] => {
  const statement = db.prepare(sql);
  try {
    const rows: T[] = [];
    while (statement.step()) rows.push(statement.getAsObject() as T);
    return rows;
  }
  finally {
    statement.free();
  }
};

function subjectName(table: string) {
  const singular = table
    .replace(/children$/i, "child")
    .replace(/people$/i, "person")
    .replace(/ies$/i, "y")
    .replace(/s$/i, "");
  const words = singular.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const name = words.map(word => word[0].toUpperCase() + word.slice(1)).join("");
  return /^[A-Za-z]/.test(name) ? name : `Entity${name}`;
}

export function introspect(db: Database): DataModel {
  const tables = query<{ name: string; sql: string }>(
    db,
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'playground_%' ORDER BY name",
  );
  const entities = tables.map(({ name, sql }) => {
    const columns = query<{
      name: string;
      type: string;
      notnull: number;
      pk: number;
      dflt_value: string | null;
    }>(db, `PRAGMA table_info(${quote(name)})`).map(row => ({
      name: row.name,
      type: row.type,
      notNull: !!row.notnull,
      primaryKey: row.pk,
      defaultValue: row.dflt_value,
    }));
    if (!columns.length) throw new Error(`Could not inspect columns of ${name}.`);
    const key = columns
      .filter(column => column.primaryKey)
      .sort((a, b) => a.primaryKey - b.primaryKey)
      .map(column => column.name);
    const indexes = query<{ name: string; unique: number }>(
      db,
      `PRAGMA index_list(${quote(name)})`,
    ).filter(index => index.unique);
    const uniqueSets = indexes.map(index =>
      query<{ name: string }>(db, `PRAGMA index_info(${quote(index.name)})`).map(row => row.name));
    const foreignRows = query<{ id: number; seq: number; table: string; from: string; to: string }>(
      db,
      `PRAGMA foreign_key_list(${quote(name)})`,
    );
    const foreignKeys = [...new Set(foreignRows.map(row => row.id))].map((id) => {
      const rows = foreignRows.filter(row => row.id === id).sort((a, b) => a.seq - b.seq);
      const fields = rows.map(row => row.from);
      return {
        id,
        columns: fields,
        target: rows[0].table,
        targetColumns: rows.map(row => row.to),
        unique:
          uniqueSets.some(
            set => set.length === fields.length && set.every(field => fields.includes(field)),
          )
          || (key.length === fields.length && key.every(field => fields.includes(field))),
      };
    });
    return {
      name: subjectName(name),
      table: name,
      sql,
      columns,
      key,
      unique: uniqueSets,
      checks: [...sql.matchAll(/CHECK\s*\(([^)]*(?:\([^)]*\)[^)]*)?)\)/gi)].map(
        match => match[1],
      ),
      rowid: !key.length && !/WITHOUT\s+ROWID/i.test(sql),
      foreignKeys,
    };
  });
  if (new Set(entities.map(entity => entity.name)).size !== entities.length) {
    throw new Error("Entity table names must resolve to distinct CASL subjects.");
  }
  const users = entities.find(entity => entity.table === "users");
  for (const field of ["id", "name", "role", "tenantId"]) {
    if (!users?.columns.some(column => column.name === field))
      throw new Error(`Built-in users must retain ${field}.`);
  }
  if (!users) throw new Error("Built-in users table is required.");
  if (users.key.length !== 1 || users.key[0] !== "id")
    throw new Error("Built-in users must retain id as primary key.");
  if (entities.some(entity => !entity.key.length && !entity.rowid))
    throw new Error("A table without a primary key must support rowid.");
  return { entities };
}

export function keyPredicate(entity: Entity, key: Record<string, SqlValue>) {
  const fields = entity.rowid ? ["rowid"] : entity.key;
  if (fields.some(field => key[field] === undefined || key[field] === null))
    throw new Error(`Missing key for ${entity.name}.`);
  return {
    sql: fields.map(field => `${quote(field)} = ?`).join(" AND "),
    params: fields.map(field => key[field]),
  };
}

export function recordKey(entity: Entity, record: Record<string, SqlValue>) {
  return Object.fromEntries(
    (entity.rowid ? ["rowid"] : entity.key).map(field => [field, record[field]]),
  );
}
