import { PGlite } from "@electric-sql/pglite";
import { defaultSeeds } from "./default-data";
import { quote } from "./model";

const defaults: Record<string, string[]> = {
  role: ["viewer", "projectAdmin", "workspaceAdmin"],
  tenant: [...new Set(defaultSeeds.users.map(user => String(user.tenantId)))],
};

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

function sqlCodePositions(sql: string) {
  const positions = new Set<number>();
  for (let i = 0; i < sql.length;) {
    if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i + 2);
      i = end < 0 ? sql.length : end;
    }
    else if (sql.startsWith("/*", i)) {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith("/*", i)) {
          depth++;
          i += 2;
        }
        else if (sql.startsWith("*/", i)) {
          depth--;
          i += 2;
        }
        else i++;
      }
    }
    else if (sql[i] === "'" || sql[i] === "\"") {
      const escaped
        = sql[i] === "'"
          && /[eE]/.test(sql[i - 1] ?? "")
          && !/[\w$]/.test(sql[i - 2] ?? "");
      const delimiter = sql[i++];
      while (i < sql.length) {
        if (escaped && sql[i] === "\\") {
          i += 2;
          continue;
        }
        if (sql[i++] === delimiter) {
          if (sql[i] === delimiter) i++;
          else break;
        }
      }
    }
    else if (
      sql[i] === "$"
      && /^\$(?:[a-zA-Z_][\w]*)?\$/.test(sql.slice(i))
    ) {
      const delimiter = sql.slice(i).match(/^\$(?:[a-zA-Z_][\w]*)?\$/)![0];
      const end = sql.indexOf(delimiter, i + delimiter.length);
      i = end < 0 ? sql.length : end + delimiter.length;
    }
    else positions.add(i++);
  }
  return positions;
}

export function splitEnumDefinitions(sql: string) {
  const definitions = new Map<string, string>();
  const codePositions = sqlCodePositions(sql);
  const pattern = new RegExp(
    String.raw`\bCREATE\s+TYPE\s+(?:(?:public|"public")\s*\.\s*)?`
    + String.raw`(?:"((?:[^"]|"")+)"|([a-zA-Z_][\w$]*))\s+AS\s+ENUM\s*\(`,
    "gi",
  );
  let remaining = "";
  let previous = 0;
  for (const match of sql.matchAll(pattern)) {
    if (!codePositions.has(match.index) || match.index < previous) continue;
    let end = match.index + match[0].length;
    while (end < sql.length && !(sql[end] === ")" && codePositions.has(end)))
      end++;
    if (end === sql.length) continue;
    end++;
    let semicolon = end;
    while (
      semicolon < sql.length
      && (!codePositions.has(semicolon) || /\s/.test(sql[semicolon]))
    )
      semicolon++;
    if (sql[semicolon] === ";") end = semicolon + 1;
    else if (semicolon < sql.length) continue;
    const name = match[1]?.replaceAll("\"\"", "\"") ?? match[2].toLowerCase();
    if (definitions.has(name))
      throw new Error(`Duplicate enum definition ${name}.`);
    definitions.set(
      name,
      `${sql.slice(match.index, end).replace(/;\s*$/, "")};`,
    );
    remaining += sql.slice(previous, match.index);
    previous = end;
  }
  remaining += sql.slice(previous);
  for (const [name, labels] of Object.entries(defaults)) {
    if (!definitions.has(name))
      definitions.set(
        name,
        `CREATE TYPE ${quote(name)} AS ENUM (${labels.map(literal).join(", ")});`,
      );
  }
  return { definitions: [...definitions.values()].join("\n"), remaining };
}

export const postgresUserSql = `CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  role role NOT NULL,
  "tenantId" tenant NOT NULL
);`;

export async function createPostgresCandidate(
  sql: string,
  seeds: Record<string, Record<string, unknown>[]>,
) {
  const db = await PGlite.create();
  try {
    const { definitions, remaining } = splitEnumDefinitions(sql);
    await db.exec(definitions);
    await db.exec(postgresUserSql);
    await db.exec(remaining);
    const ids = await db.query<{
      table_name: string;
      data_type: string;
      column_default: string | null;
    }>(`
      SELECT c.table_name, c.data_type, c.column_default
      FROM information_schema.columns c
      JOIN information_schema.table_constraints t ON t.table_schema = c.table_schema
        AND t.table_name = c.table_name AND t.constraint_type = 'PRIMARY KEY'
      JOIN information_schema.key_column_usage k ON k.constraint_schema = t.constraint_schema
        AND k.constraint_name = t.constraint_name AND k.table_name = t.table_name
        AND k.column_name = c.column_name
      WHERE c.table_schema = 'public' AND c.column_name = 'id'
        AND (SELECT count(*) FROM information_schema.key_column_usage p
             WHERE p.constraint_schema = t.constraint_schema AND p.constraint_name = t.constraint_name
               AND p.table_name = t.table_name) = 1`);
    for (const id of ids.rows) {
      if (
        !["text", "character varying"].includes(id.data_type)
        || !id.column_default
      )
        throw new Error(
          `${id.table_name}.id must be text with a UUID-generating default.`,
        );
      const sample = (
        await db.query<{ first: string; second: string }>(
          `SELECT (${id.column_default})::text AS first, (${id.column_default})::text AS second`,
        )
      ).rows[0];
      const uuid
        = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (
        !uuid.test(sample.first)
        || !uuid.test(sample.second)
        || sample.first === sample.second
      )
        throw new Error(
          `${id.table_name}.id must be text with a UUID-generating default.`,
        );
    }
    await db.exec(`
      CREATE TABLE playground_model (id INTEGER PRIMARY KEY CHECK (id = 1), sql TEXT NOT NULL, seeds TEXT NOT NULL);
      CREATE TABLE playground_policy (id INTEGER PRIMARY KEY CHECK (id = 1), source TEXT NOT NULL);
    `);
    await db.query("INSERT INTO playground_model VALUES (1, $1, $2)", [
      sql,
      JSON.stringify(seeds),
    ]);
    for (const [table, records] of Object.entries(seeds)) {
      const columns = await db.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1",
        [table],
      );
      for (const record of records) {
        const fields = Object.keys(record);
        const names = fields.map(
          field =>
            columns.rows.find(column => column.column_name === field)
              ?.column_name
              ?? columns.rows.find(
                column =>
                  column.column_name.toLowerCase() === field.toLowerCase(),
              )?.column_name
              ?? field,
        );
        const placeholders = fields.map((_, index) => `$${index + 1}`);
        await db.query(
          `INSERT INTO ${quote(table)} (${names.map(quote).join(", ")}) VALUES (${placeholders.join(", ")})`,
          Object.values(record),
        );
      }
    }
    return db;
  }
  catch (error) {
    await db.close();
    throw error;
  }
}

export const postgresDefaultSql = `
CREATE TYPE role AS ENUM ('viewer', 'projectAdmin', 'workspaceAdmin');
CREATE TYPE tenant AS ENUM ('tenant-1', 'tenant-2');
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  "tenantId" tenant NOT NULL
);
CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  "tenantId" tenant NOT NULL,
  "workspaceId" TEXT NOT NULL REFERENCES workspaces(id),
  status TEXT NOT NULL CHECK (status IN ('active', 'planning', 'archived'))
);
CREATE TABLE project_memberships (
  "projectId" TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES users(id),
  role role NOT NULL DEFAULT 'projectAdmin',
  PRIMARY KEY ("projectId", "userId")
);
CREATE TABLE workspace_memberships (
  "workspaceId" TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY ("workspaceId", "userId")
);
-- @relation projects.members -> users via project_memberships(projectId, userId)
-- @relation workspaces.members -> users via workspace_memberships(workspaceId, userId)
`;
