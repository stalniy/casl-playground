import { protocol } from "@electric-sql/pglite";
import type { DbAdapter } from "../db/createDbAdapter";
import { describeColumn } from "../db/describeColumn";
import type { ColumnDetails } from "../../domain/ColumnType";
import { quote } from "../db/quote";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "../db/invalidDatabaseInput";
import { DEFAULT_READONLY_SCHEMA_SQL } from "../seeds/defaultEntitySchema";
import type { Column, EntityTypeMetadata, ForeignKey, Identity } from "../../../app/domain";
import { scenarios } from "../../../app/scenarios";

import { parseTableMetadata } from "../../domain/parseTableMetadata";
import { EntitySchema } from "../../domain/EntitySchema";
import { failure, success, type Result, type DomainError } from "../../domain/result";

export type EntitySchemaSeeds = Record<string, Record<string, unknown>[]>;

const RESERVED_SCHEMA_ERROR = `"casl-playground" is a reserved schema name.`;

export class EntitySchemaRepository {
  readonly #db: DbAdapter;

  constructor(db: DbAdapter) {
    this.#db = db;
  }

  async schemaExists() {
    const { rows } = await this.#db.query<{ initialized: boolean }>(
      `SELECT to_regclass('"casl-playground".playground_entity_schema') IS NOT NULL AS initialized`,
    );
    return rows[0].initialized;
  }

  async migrateLegacySchema() {
    const { rows } = await this.#db.query<{ needed: boolean }>(`
      SELECT to_regclass('"casl-playground".playground_entity_schema') IS NULL
        AND to_regclass('public.playground_entity_schema') IS NOT NULL AS needed
    `);
    if (!rows[0].needed) return;

    await this.#db.exec(`
      CREATE SCHEMA "casl-playground";
      ALTER TABLE public.playground_entity_schema SET SCHEMA "casl-playground";
      ALTER TABLE public.playground_policy SET SCHEMA "casl-playground";
    `);
  }

  async getEntitySchemaMetadata() {
    const { rows } = await this.#db.query<{ sql: string; seeds: string }>(
      `SELECT sql, seeds FROM "casl-playground".playground_entity_schema WHERE id = 1`,
    );
    return rows[0];
  }

  async getLegacyDatabaseId() {
    const { rows } = await this.#db.query<{ database_id: string | null }>(`
    SELECT to_jsonb(entity_schema)->>'active_database' AS database_id
    FROM "casl-playground".playground_entity_schema entity_schema WHERE id = 1
  `);
    return rows[0].database_id;
  }

  async resetSchema() {
    await this.#db.exec("RESET ALL");
    const { rows } = await this.#db.query<{ nspname: string }>(`
      SELECT nspname FROM pg_namespace
      WHERE nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
        AND nspname NOT IN ('information_schema', 'casl-playground')
    `);
    for (const { nspname } of rows) {
      await this.#db.exec(`DROP SCHEMA ${quote(nspname)} CASCADE`);
    }
    await this.#db.exec("CREATE SCHEMA public AUTHORIZATION pg_database_owner; GRANT USAGE ON SCHEMA public TO PUBLIC; SET LOCAL search_path TO public;");
  }

  initializeEntitySchema(sql: string, seeds: EntitySchemaSeeds) {
    return this.#db.transaction(tx => initializeSchema(tx, sql, seeds));
  }

  initializeAndFindEntitySchema(sql: string, seeds: EntitySchemaSeeds) {
    return this.#db.transaction(async (tx) => {
      const initialized = await initializeSchema(tx, sql, seeds);
      if (!initialized.ok) return initialized;
      return tx.getRepository("EntitySchema").findEntitySchema();
    });
  }

  applySeeds(seeds: EntitySchemaSeeds) {
    return this.#db.transaction(tx => insertSeeds(tx, seeds));
  }

  async findEntitySchema(): Promise<Result<EntitySchema, DomainError>> {
    return this.#db.transaction(async (tx) => {
      const tables = await tx.query<TableRow>(`
        SELECT
          c.relname AS name,
          obj_description(c.oid, 'pg_class') AS comment
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
        ORDER BY c.relname
      `.trim());

      const columnDetails = new Map<Column, ColumnDetails>();
      const entityTypes: EntityTypeMetadata[] = [];
      for (const { name, comment } of tables.rows) {
        const result = await tx.query<Column>(
          `SELECT
          a.attname AS name,
          format_type(a.atttypid, a.atttypmod) AS type,
          a.attnotnull AS "notNull",
          COALESCE(array_position(pk.conkey, a.attnum), 0)::int AS "primaryKey",
          pg_get_expr(d.adbin, d.adrelid) AS "defaultValue",
          (
            SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder)
            FROM pg_enum e
            WHERE e.enumtypid = a.atttypid
          ) AS "enumValues"
        FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
          LEFT JOIN pg_constraint pk ON pk.conrelid = c.oid AND pk.contype = 'p'
        WHERE n.nspname = 'public'
          AND c.relname = $1
          AND a.attnum > 0
          AND NOT a.attisdropped
        ORDER BY a.attnum`,
          [name],
        );
        const columns = result.rows;
        const key = columns
          .filter(c => c.primaryKey)
          .sort((a, b) => a.primaryKey - b.primaryKey)
          .map(c => c.name);
        const foreign = await tx.query<ForeignKey>(
          `SELECT
          f.oid::int AS id,
          f.conname AS name,
          ARRAY(
            SELECT a.attname
            FROM unnest(f.conkey) WITH ORDINALITY AS k(num, ord)
              JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = k.num
            ORDER BY k.ord
          ) AS columns,
          target.relname AS target,
          target_schema.nspname AS "targetSchema",
          ARRAY(
            SELECT a.attname
            FROM unnest(f.confkey) WITH ORDINALITY AS k(num, ord)
            JOIN pg_attribute a ON a.attrelid = f.confrelid AND a.attnum = k.num
            ORDER BY k.ord
          ) AS "targetColumns",
          EXISTS (
            SELECT 1
            FROM pg_constraint u
            WHERE u.conrelid = f.conrelid
              AND u.contype IN ('u','p')
              AND u.conkey = f.conkey
          ) AS "unique"
        FROM pg_constraint f
          JOIN pg_class source ON source.oid = f.conrelid
          JOIN pg_namespace n ON n.oid = source.relnamespace
          JOIN pg_class target ON target.oid = f.confrelid
          JOIN pg_namespace target_schema ON target_schema.oid = target.relnamespace
        WHERE n.nspname = 'public'
          AND source.relname = $1
          AND f.contype = 'f'
        ORDER BY f.oid`,
          [name],
        );
        const foreignKeys = foreign.rows;
        const constraints = await tx.query<{
          columns: string[];
          kind: string;
          definition: string;
        }>(
          `SELECT
          ARRAY(
            SELECT a.attname
            FROM unnest(u.conkey) WITH ORDINALITY AS k(num, ord)
              JOIN pg_attribute a ON a.attrelid = u.conrelid AND a.attnum = k.num
            ORDER BY k.ord
          ) AS columns,
          u.contype AS kind,
          pg_get_constraintdef(u.oid) AS definition
        FROM pg_constraint u
          JOIN pg_class c ON c.oid = u.conrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = $1
          AND u.contype IN ('u', 'p', 'c')`,
          [name],
        );
        if (!key.length) return failure("invalid", `Table ${name} requires a primary key.`);

        const checks = constraints.rows.filter(item => item.kind === "c").map(item => item.definition);
        for (const column of columns) {
          columnDetails.set(column, describeColumn(column, checks));
        }

        entityTypes.push({
          name: entityName(name),
          comment,
          table: name,
          columns,
          key,
          unique: constraints.rows.filter(item => item.kind !== "c").map(item => item.columns),
          checks,
          foreignKeys,
        });
      }
      if (new Set(entityTypes.map(entity => entity.name)).size !== entityTypes.length) {
        return failure("invalid", "Entity table names must resolve to distinct entity names.");
      }
      const userEntityType = entityTypes.find(entity => entity.table === "users");
      if (!isValidUserEntityType(userEntityType)) {
        return failure("invalid", "The built-in users table must retain its identity fields and primary key.");
      }
      const metadata = parseTableMetadata(entityTypes);
      if (!metadata.ok) return metadata;

      return success(new EntitySchema(entityTypes, columnDetails));
    });
  }
}

async function initializeSchema(
  tx: DbAdapter,
  sql: string,
  seeds: EntitySchemaSeeds,
) {
  if (!await tx.getRepository("EntitySchema").schemaExists()) {
    await tx.exec(`
      CREATE SCHEMA "casl-playground";
      CREATE TABLE "casl-playground".playground_entity_schema (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        sql TEXT NOT NULL,
        seeds TEXT NOT NULL
      );
      CREATE TABLE "casl-playground".playground_policy (scenario_id TEXT PRIMARY KEY, source TEXT);
    `);
    await tx.getRepository("Policy").initializeRows(scenarios.map(({ id }) => id));
  }
  await tx.exec(DEFAULT_READONLY_SCHEMA_SQL);
  let reservedSchemaAttempt = false;
  try {
    await tx.execScript(sql, (notice) => {
      if (isReservedSchemaCollision(notice)) reservedSchemaAttempt = true;
    });
  }
  catch (error) {
    if (reservedSchemaAttempt
      || (error instanceof protocol.messages.DatabaseError && isReservedSchemaCollision(error))) {
      return failure("invalid", RESERVED_SCHEMA_ERROR);
    }
    return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.entitySchemaSql);
  }
  if (reservedSchemaAttempt) return failure("invalid", RESERVED_SCHEMA_ERROR);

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
    await tx.query(`
      INSERT INTO "casl-playground".playground_entity_schema (id, sql, seeds) VALUES (1, $1, '{}')
      ON CONFLICT (id) DO UPDATE SET sql = EXCLUDED.sql
    `, [sql]);
  }
  catch (error) {
    return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.entitySchemaMetadata);
  }
  return insertSeeds(tx, seeds);
}

function isReservedSchemaCollision({ code, message }: { code?: string; message?: string }) {
  return code === "42P06" && message?.startsWith(`schema "casl-playground" already exists`);
}

async function insertSeeds(
  db: DbAdapter,
  seeds: EntitySchemaSeeds,
) {
  await db.query(`UPDATE "casl-playground".playground_entity_schema SET seeds = $1 WHERE id = 1`, [
    JSON.stringify(seeds),
  ]);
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
        return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.seedInsert, `Seed collection "${table}": `);
      }
    }
  }
  return success(undefined);
}

interface TableRow {
  comment: string | null;
  name: string;
}

function entityName(table: string) {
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

const EXPECTED_USER_COLUMNS: ReadonlyArray<keyof Identity> = ["id", "name", "role", "tenantId"];
function isValidUserEntityType(entityType: EntityTypeMetadata | undefined) {
  return entityType
    && entityType.key.length === 1
    && entityType.key[0] === "id"
    && EXPECTED_USER_COLUMNS.every(field =>
      entityType.columns.some(column => column.name === field));
}
