import { PGlite, type Transaction } from "@electric-sql/pglite";
import { failure, success, type DomainError, type Result } from "../../domain/result";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "./input-error";

export async function createPostgresDb(
  sql: string,
  seeds: Record<string, Record<string, unknown>[]>,
): Promise<Result<PGlite, DomainError>> {
  const db = await PGlite.create();
  let initialized: Result<void, DomainError>;
  try {
    initialized = await db.transaction(async (tx) => {
      const result = await initializePostgresDb(tx, sql, seeds);
      if (!result.ok) await tx.rollback();
      return result;
    });
  }
  catch (error) {
    await db.close();
    return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.constraintViolation);
  }
  if (!initialized.ok) {
    await db.close();
    return initialized;
  }
  return success(db);
}

export async function initializePostgresDb(
  tx: Transaction,
  sql: string,
  seeds: Record<string, Record<string, unknown>[]>,
) {
  await tx.exec(readonlyDefaultSql);
  const encoded = Array.from(new TextEncoder().encode(sql), byte => byte.toString(16).padStart(2, "0")).join("");
  try {
    await tx.exec(`DO $$ BEGIN EXECUTE convert_from(decode('${encoded}', 'hex'), 'UTF8'); END $$`);
  }
  catch (error) {
    return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.modelSql);
  }
  const ids = await tx.query<{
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
      return failure("invalid", `${id.table_name}.id must be text with a UUID-generating default.`);
    let sample: { first: string; second: string };
    try {
      sample = (await tx.query<{ first: string; second: string }>(
        `SELECT (${id.column_default})::text AS first, (${id.column_default})::text AS second`,
      )).rows[0];
    }
    catch (error) {
      return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.idDefaultExpression);
    }
    const uuid
      = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (
      !uuid.test(sample.first)
      || !uuid.test(sample.second)
      || sample.first === sample.second
    )
      return failure("invalid", `${id.table_name}.id must be text with a UUID-generating default.`);
  }
  try {
    await tx.exec(`
    CREATE TABLE playground_model (id INTEGER PRIMARY KEY CHECK (id = 1), sql TEXT NOT NULL, seeds TEXT NOT NULL);
    CREATE TABLE playground_policy (scenario_id TEXT PRIMARY KEY, source TEXT NOT NULL);
  `);
    await tx.query("INSERT INTO playground_model VALUES (1, $1, $2)", [
      sql,
      "{}",
    ]);
  }
  catch (error) {
    return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.modelMetadata);
  }
  return applySeeds(tx, seeds);
}

export async function applySeeds(
  db: PGlite | Transaction,
  seeds: Record<string, Record<string, unknown>[]>,
) {
  await db.query("UPDATE playground_model SET seeds = $1 WHERE id = 1", [JSON.stringify(seeds)]);
  for (const [table, records] of Object.entries(seeds)) {
    const columns = await db.query<{ column_name: string; data_type: string }>(
      "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1",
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
      const placeholders = names.map((name, index) =>
        columns.rows.find(column => column.column_name === name)?.data_type === "bytea"
        && typeof record[fields[index]] === "string"
          ? `$${index + 1}::text::bytea`
          : `$${index + 1}`);
      try {
        await db.query(
          `INSERT INTO ${quote(table)} (${names.map(quote).join(", ")}) VALUES (${placeholders.join(", ")})`,
          Object.values(record),
        );
      }
      catch (error) {
        return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.seedInsert);
      }
    }
  }
  return success(undefined);
}

export const quote = (value: string) => `"${value.replaceAll("\"", "\"\"")}"`;

export const readonlyDefaultSql = `
-- built-in users table is read-only.
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  "tenantId" TEXT NOT NULL
);
-- end of readonly definition
`.trim();

export const postgresDefaultSql = `
CREATE TYPE role AS ENUM ('viewer', 'projectAdmin', 'workspaceAdmin');
CREATE TYPE tenant AS ENUM ('tenant-1', 'tenant-2');
CREATE TYPE project_status AS ENUM ('active', 'planning', 'archived');

ALTER TABLE users
  ALTER COLUMN role TYPE role USING role::role,
  ALTER COLUMN "tenantId" TYPE tenant USING "tenantId"::tenant;

-- @bind allows to bind user field to acting user field
COMMENT ON TABLE users IS '@bind("tenantId" = actor.tenantId)';

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  "tenantId" tenant NOT NULL
);
COMMENT ON TABLE workspaces IS '@bind("tenantId" = actor.tenantId)';

CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  "tenantId" tenant NOT NULL,
  "workspaceId" TEXT NOT NULL REFERENCES workspaces(id),
  status project_status NOT NULL,
  UNIQUE (id, "tenantId")
);
-- embedding allows to manage this entity through parent entity type
-- It's possible to define multiple embedded entities: @embed(table as embedded_field, another_table as another_embedded_field, ...)
COMMENT ON TABLE projects IS '@embed(project_memberships as members) @bind("tenantId" = actor.tenantId)';

CREATE TABLE project_memberships (
  "tenantId" tenant NOT NULL,
  "projectId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES users(id),
  role role NOT NULL DEFAULT 'projectAdmin',
  PRIMARY KEY ("projectId", "userId"),
  FOREIGN KEY ("projectId", "tenantId") REFERENCES projects(id, "tenantId") ON DELETE CASCADE
);
COMMENT ON TABLE project_memberships IS '@bind("tenantId" = actor.tenantId)';
`;
