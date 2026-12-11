import type { PGlite } from "@electric-sql/pglite";
import type { Column, DataModel, Entity, ForeignKey } from "./model";

interface TableRow {
  name: string;
}
interface ColumnRow {
  name: string;
  type: string;
  not_null: boolean;
  primary_key: number;
  default_value: string | null;
  enum_labels: string[] | null;
}
interface ForeignRow {
  id: number;
  columns: string[];
  target: string;
  target_columns: string[];
  unique: boolean;
}

function subjectName(table: string) {
  const singular = table
    .replace(/children$/i, "child")
    .replace(/people$/i, "person")
    .replace(/ies$/i, "y")
    .replace(/s$/i, "");
  const name = singular
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(word => word[0].toUpperCase() + word.slice(1))
    .join("");
  return /^[A-Za-z]/.test(name) ? name : `Entity${name}`;
}

export async function introspectPostgres(db: PGlite): Promise<DataModel> {
  const tables
    = await db.query<TableRow>(`SELECT c.relname AS name FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p') AND c.relname NOT LIKE 'playground\\_%' ESCAPE '\\' ORDER BY c.relname`);
  const entities: Entity[] = [];
  for (const { name } of tables.rows) {
    const result = await db.query<ColumnRow>(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
      a.attnotnull AS not_null, COALESCE(array_position(pk.conkey, a.attnum), 0)::int AS primary_key,
      pg_get_expr(d.adbin, d.adrelid) AS default_value,
      (SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = a.atttypid) AS enum_labels
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      LEFT JOIN pg_constraint pk ON pk.conrelid = c.oid AND pk.contype = 'p'
      WHERE n.nspname = 'public' AND c.relname = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
      [name],
    );
    const columns: Column[] = result.rows.map(row => ({
      name: row.name,
      type: row.type,
      notNull: row.not_null,
      primaryKey: row.primary_key,
      defaultValue: row.default_value,
      ...(row.enum_labels ? { enumValues: row.enum_labels } : {}),
    }));
    const key = columns
      .filter(c => c.primaryKey)
      .sort((a, b) => a.primaryKey - b.primaryKey)
      .map(c => c.name);
    const foreign = await db.query<ForeignRow>(
      `SELECT f.oid::int AS id,
      ARRAY(SELECT a.attname FROM unnest(f.conkey) WITH ORDINALITY AS k(num, ord)
        JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = k.num ORDER BY k.ord) AS columns,
      target.relname AS target,
      ARRAY(SELECT a.attname FROM unnest(f.confkey) WITH ORDINALITY AS k(num, ord)
        JOIN pg_attribute a ON a.attrelid = f.confrelid AND a.attnum = k.num ORDER BY k.ord) AS target_columns,
      EXISTS (SELECT 1 FROM pg_constraint u WHERE u.conrelid = f.conrelid AND u.contype IN ('u','p') AND u.conkey = f.conkey) AS unique
      FROM pg_constraint f JOIN pg_class source ON source.oid = f.conrelid JOIN pg_namespace n ON n.oid = source.relnamespace
      JOIN pg_class target ON target.oid = f.confrelid WHERE n.nspname = 'public' AND source.relname = $1 AND f.contype = 'f' ORDER BY f.oid`,
      [name],
    );
    const foreignKeys: ForeignKey[] = foreign.rows.map(row => ({
      id: row.id,
      columns: row.columns,
      target: row.target,
      targetColumns: row.target_columns,
      unique: row.unique,
    }));
    const constraints = await db.query<{ columns: string[]; kind: string; definition: string }>(
      `SELECT ARRAY(
      SELECT a.attname FROM unnest(u.conkey) WITH ORDINALITY AS k(num, ord)
      JOIN pg_attribute a ON a.attrelid = u.conrelid AND a.attnum = k.num ORDER BY k.ord
    ) AS columns, u.contype AS kind, pg_get_constraintdef(u.oid) AS definition
      FROM pg_constraint u JOIN pg_class c ON c.oid = u.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = $1 AND u.contype IN ('u', 'p', 'c')`,
      [name],
    );
    if (!key.length) throw new Error(`Table ${name} requires a primary key.`);
    entities.push({
      name: subjectName(name),
      table: name,
      columns,
      key,
      unique: constraints.rows.filter(item => item.kind !== "c").map(item => item.columns),
      checks: constraints.rows.filter(item => item.kind === "c").map(item => item.definition),
      foreignKeys,
    });
  }
  if (new Set(entities.map(entity => entity.name)).size !== entities.length)
    throw new Error(
      "Entity table names must resolve to distinct CASL subjects.",
    );
  const users = entities.find(entity => entity.table === "users");
  if (
    !users
    || users.key.length !== 1
    || users.key[0] !== "id"
    || !["id", "name", "role", "tenantId"].every(field =>
      users.columns.some(column => column.name === field))
  )
    throw new Error(
      "The built-in users table must retain its identity fields and primary key.",
    );
  if (
    users.columns.find(column => column.name === "role")?.type !== "role"
    || users.columns.find(column => column.name === "tenantId")?.type
    !== "tenant"
  )
    throw new Error(
      "The built-in users table must retain its role and tenant enum types.",
    );
  const source
    = (
      await db.query<{ sql: string }>(
        "SELECT sql FROM playground_model WHERE id = 1",
      )
    ).rows[0]?.sql ?? "";
  for (const line of source
    .split(/\r?\n/)
    .filter(value => /^\s*--\s*@relation\b/i.test(value))) {
    const declaration = line.match(
      new RegExp(String.raw`^\s*--\s*@relation\s+(\w+)\.(\w+)\s*->\s*(\w+)\s+via\s+`
        + String.raw`(\w+)\s*\(\s*([\w+]+)\s*(?:,\s*([\w+]+)\s*)?\)\s*$`, "i"),
    );
    if (!declaration)
      throw new Error(`Invalid relation declaration: ${line.trim()}`);
    const [
      ,
      ownerName,
      field,
      targetName,
      storageName,
      ownerColumn,
      targetColumn,
    ] = declaration;
    const owner = entities.find(entity => entity.table === ownerName);
    const target = entities.find(entity => entity.table === targetName);
    const storage = entities.find(entity => entity.table === storageName);
    if (
      !owner
      || !target
      || !storage
      || owner.columns.some(column => column.name === field)
      || owner.arrayRelations?.some(relation => relation.field === field)
    )
      throw new Error(`Invalid or ambiguous relation ${ownerName}.${field}.`);
    const matches = (columns: string[], expected: string[]) =>
      columns.length === expected.length
      && columns.every((column, index) => column === expected[index]);
    const ownerLinks = storage.foreignKeys.filter(
      fk =>
        fk.target === ownerName
        && matches(fk.columns, ownerColumn.split("+"))
        && matches(fk.targetColumns, owner.key),
    );
    const targetLinks = targetColumn
      ? storage.foreignKeys.filter(
          fk =>
            fk.target === targetName
            && matches(fk.columns, targetColumn.split("+"))
            && matches(fk.targetColumns, target.key),
        )
      : [];
    if (
      ownerLinks.length !== 1
      || (targetColumn ? targetLinks.length !== 1 : storage !== target)
    )
      throw new Error(
        `Invalid or ambiguous relation mapping for ${ownerName}.${field}.`,
      );
    if (targetColumn) {
      const fields = [...ownerColumn.split("+"), ...targetColumn.split("+")];
      if (
        new Set(fields).size !== fields.length
          || !storage.unique?.some(
            set =>
              set.length === fields.length
              && set.every(column => fields.includes(column)),
          )
      )
        throw new Error(
          `Relation ${ownerName}.${field} requires a unique join key.`,
        );
    }
    (owner.arrayRelations ??= []).push({
      field,
      target: targetName,
      storage: storageName,
      ownerForeignKey: ownerLinks[0].id,
      ...(targetColumn ? { targetForeignKey: targetLinks[0].id } : {}),
    });
  }
  return { entities };
}
