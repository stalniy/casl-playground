import { invalidInput } from "../../domain/errors.ts";
import { protocol } from "@electric-sql/pglite";
import type { DbAdapter } from "../db/createDbAdapter.ts";
import { describeColumn, type PostgresColumn } from "../db/describeColumn.ts";
import { quote } from "../db/quote.ts";
import { invalidDatabaseInput } from "../db/invalidDatabaseInput.ts";
import { DEFAULT_READONLY_SCHEMA_SQL } from "../seeds/defaultEntitySchema.ts";
import type { ForeignKey } from "../../../app/domain.ts";
import { scenarios } from "../../../app/scenarios.ts";

import { parseTableMetadata } from "../../domain/parseTableMetadata.ts";
import {
  EntitySchema,
  type LoadedEntityTypeMetadata,
  validatePlaygroundEntityTypes,
} from "../../domain/EntitySchema.ts";
import { failure, success } from "../../domain/result.ts";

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

  initializeAndFindEntitySchema(sql: string, seeds: EntitySchemaSeeds) {
    return this.#db.transaction(async (tx) => {
      const initialized = await initializeSchema(tx, sql, seeds);
      if (!initialized.ok) return initialized;
      const schema = await tx.getRepository("EntitySchema").findEntitySchema();
      if (!schema.ok) return schema;
      const inserted = await insertSeeds(tx, seeds, schema.value);
      return inserted.ok ? schema : inserted;
    });
  }

  applySeeds(seeds: EntitySchemaSeeds) {
    return this.#db.transaction(async (tx) => {
      const schema = await tx.getRepository("EntitySchema").findEntitySchema();
      if (!schema.ok) return schema;
      await tx.query(`UPDATE "casl-playground".playground_entity_schema SET seeds = $1 WHERE id = 1`, [
        JSON.stringify(seeds),
      ]);
      return insertSeeds(tx, seeds, schema.value);
    });
  }

  findEntitySchema() {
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

      const entityTypes: LoadedEntityTypeMetadata[] = [];
      for (const { name, comment } of tables.rows) {
        const result = await tx.query<PostgresColumn>(
          `SELECT
          a.attname AS name,
          format_type(a.atttypid, a.atttypmod) AS "storageDataType",
          a.attnotnull AS "notNull",
          COALESCE(array_position(pk.conkey, a.attnum), 0)::int AS "primaryKey",
          CASE WHEN a.attidentity = '' THEN pg_get_expr(d.adbin, d.adrelid)
            ELSE format('nextval(%L::regclass)', pg_get_serial_sequence(
              COALESCE(pg_partition_root(c.oid), c.oid::regclass)::text, a.attname
            ))
          END AS "defaultValue",
          a.attidentity = 'a' AS "isGenAsIdentityAlways",
          (
            SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder)
            FROM pg_enum e
            WHERE e.enumtypid = COALESCE(NULLIF(t.typelem, 0), a.atttypid)
          ) AS "enumValues"
        FROM pg_attribute a
          JOIN pg_type t ON t.oid = a.atttypid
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
        const checks = constraints.rows.filter(item => item.kind === "c").map(item => item.definition);

        entityTypes.push({
          name: entityName(name),
          comment,
          table: name,
          columns: columns.map(column => describeColumn(column, checks)),
          key,
          unique: constraints.rows.filter(item => item.kind !== "c").map(item => item.columns),
          checks,
          foreignKeys,
        });
      }
      const validated = validatePlaygroundEntityTypes(entityTypes);
      if (!validated.ok) return validated;
      const metadata = parseTableMetadata(entityTypes);
      if (!metadata.ok) return metadata;

      return success(new EntitySchema(entityTypes));
    });
  }
}

async function initializeSchema(tx: DbAdapter, sql: string, seeds: EntitySchemaSeeds) {
  const isSchemaExist = await tx.getRepository("EntitySchema").schemaExists();
  if (!isSchemaExist) {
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
      return failure(invalidInput({ code: "reserved_schema_name", message: RESERVED_SCHEMA_ERROR }));
    }
    return invalidDatabaseInput(error, { code: "schema_sql_rejected" });
  }
  if (reservedSchemaAttempt) return failure(invalidInput({ code: "reserved_schema_name", message: RESERVED_SCHEMA_ERROR }));

  try {
    await tx.query(`
      INSERT INTO "casl-playground".playground_entity_schema (id, sql, seeds) VALUES (1, $1, $2)
      ON CONFLICT (id) DO UPDATE SET sql = EXCLUDED.sql, seeds = EXCLUDED.seeds
    `, [sql, JSON.stringify(seeds)]);
  }
  catch (error) {
    return invalidDatabaseInput(error, { code: "schema_metadata_save_rejected" });
  }
  return success(undefined);
}

function isReservedSchemaCollision({ code, message }: { code?: string; message?: string }) {
  return code === "42P06" && message?.startsWith(`schema "casl-playground" already exists`);
}

async function insertSeeds(
  db: DbAdapter,
  seeds: EntitySchemaSeeds,
  schema: EntitySchema,
) {
  const params: unknown[] = [];
  const inserts: string[] = [];
  const tables = new Map(schema.listEntityTypeMetadata().map(entity => [entity.table, entity]));
  for (const [table, records] of Object.entries(seeds)) {
    if (!records.length) continue;
    const columns = tables.get(table)?.columns ?? [];
    const batches = new Map<string, string[]>();
    for (const record of records) {
      const names = [];
      const placeholders = [];
      for (const field of Object.keys(record).sort()) {
        const column = columns.find(column => column.name === field)
          ?? columns.find(column => column.name.toLowerCase() === field.toLowerCase());
        const value = record[field];
        names.push(quote(column?.name ?? field));
        params.push(value);
        const parameter = `$${params.length}`;
        placeholders.push(column?.storageDataType === "bytea" && typeof value === "string"
          ? `${parameter}::text::bytea`
          : parameter);
      }
      const fields = names.join(", ");
      const values = `(${placeholders.join(", ")})`;
      const batch = batches.get(fields);
      if (batch) batch.push(values);
      else batches.set(fields, [values]);
    }
    for (const [fields, values] of batches) {
      const insert = `INSERT INTO ${quote(table)} (${fields}) VALUES ${values.join(", ")}`;
      inserts.push(`seed_${inserts.length} AS (${insert})`);
    }
  }
  if (!inserts.length) return success(undefined);

  try {
    await db.query(`WITH ${inserts.join(", ")} SELECT 1`, params);
  }
  catch (error) {
    const table = error instanceof protocol.messages.DatabaseError ? error.table : undefined;
    const context = table ? `Seed collection "${table}": ` : "Seeds: ";
    return invalidDatabaseInput(error, { code: "seed_rejected", table }, context);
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
