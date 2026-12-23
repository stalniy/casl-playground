import { HTTPException } from "hono/http-exception";
import type { DbAdapter } from "../db/createDbAdapter";
import { type EntityType, type Row } from "../../app/domain";
import { quote } from "../db/postgres-schema";

export type RecordPredicate = (alias: string, offset: number) => {
  sql: string;
  params: unknown[];
};

type PermissionPredicates = Record<"update" | "delete", RecordPredicate>;
export type RowWithPermissions = Record<string, unknown> & { $permissions: Record<"update" | "delete", boolean> };

function recordJson(entity: EntityType, data: Row) {
  const values = { ...data };
  for (const column of entity.columns) {
    const value = values[column.name];
    if (/^jsonb?$/.test(column.type) && typeof value === "string")
      values[column.name] = JSON.parse(value);
  }
  return JSON.stringify(values, (_, value: unknown) => {
    if (typeof value === "bigint") return String(value);
    if (typeof value === "number" && !Number.isFinite(value)) return String(value);
    if (value instanceof Uint8Array)
      return "\\x" + Array.from(value, byte => byte.toString(16).padStart(2, "0")).join("");
    return value;
  });
}

export function entityRepository(adapter: DbAdapter) {
  const { query, transaction } = adapter;
  const keyWhere = (entity: EntityType, key: Row, alias = entity.table, offset = 0) => {
    if (entity.key.some(field => key[field] === undefined || key[field] === null))
      throw new HTTPException(400, { message: "Missing record key." });
    return {
      sql: entity.key.map((field, i) => `${quote(alias)}.${quote(field)} = $${offset + i + 1}`).join(" AND "),
      params: entity.key.map(field => key[field]),
    };
  };
  function selectFields(entity: EntityType, params: unknown[], permissions?: PermissionPredicates) {
    const fields = `${quote(entity.table)}.*`;
    if (!permissions) return fields;
    const update = permissions.update(entity.table, params.length);
    params.push(...update.params);
    const remove = permissions.delete(entity.table, params.length);
    params.push(...remove.params);
    return `${fields}, jsonb_build_object('update', COALESCE((${update.sql}), false), 'delete', COALESCE((${remove.sql}), false)) AS "$permissions"`;
  }
  function find(
    entity: EntityType,
    key: Row,
    predicate?: RecordPredicate,
  ): Promise<Row | undefined>;
  function find(
    entity: EntityType,
    key: Row,
    predicate: RecordPredicate | undefined,
    permissions: PermissionPredicates,
  ): Promise<RowWithPermissions | undefined>;
  async function find(
    entity: EntityType,
    key: Row,
    predicate?: RecordPredicate,
    permissions?: PermissionPredicates,
  ): Promise<Row | RowWithPermissions | undefined> {
    const keyFilter = keyWhere(entity, key);
    const filter = predicate?.(entity.table, keyFilter.params.length);
    const params = [...keyFilter.params, ...filter?.params ?? []];
    const fields = selectFields(entity, params, permissions);
    return (await query<Row | RowWithPermissions>(
      `SELECT ${fields} FROM ${quote(entity.table)} WHERE ${keyFilter.sql}${filter ? ` AND (${filter.sql})` : ""}`,
      params,
    )).rows[0];
  }
  function list(
    entity: EntityType,
    predicate: RecordPredicate,
    permissions: PermissionPredicates,
  ): Promise<RowWithPermissions[]>;
  function list(entity: EntityType, predicate?: RecordPredicate): Promise<Row[]>;
  async function list(
    entity: EntityType,
    predicate?: RecordPredicate,
    permissions?: PermissionPredicates,
  ) {
    const filter = predicate?.(entity.table, 0);
    const params = [...filter?.params ?? []];
    const fields = selectFields(entity, params, permissions);
    return (await query<Row | RowWithPermissions>(
      `SELECT ${fields} FROM ${quote(entity.table)}${filter ? ` WHERE ${filter.sql}` : ""} ORDER BY ${entity.key.map(quote).join(", ")}`,
      params,
    )).rows;
  }
  const proposedQuery = (
    entity: EntityType,
    current: Row,
    data: Row,
    predicate: RecordPredicate,
  ) => {
    const key = keyWhere(entity, current, "__current", 1);
    const params: unknown[] = [recordJson(entity, data), ...key.params];
    const before = predicate("__current", params.length);
    params.push(...before.params);
    const after = predicate(entity.table, params.length);
    params.push(...after.params);
    return {
      sql: `SELECT ${quote(entity.table)}.*
FROM ${quote(entity.table)} AS "__current"
CROSS JOIN LATERAL jsonb_populate_record("__current", $1::jsonb) AS ${quote(entity.table)}
WHERE ${key.sql} AND (${before.sql}) AND (${after.sql})`,
      params,
    };
  };

  return {
    transaction,
    find,
    list,
    async defaults(entity: EntityType, data: Row) {
      const values = { ...data };
      for (const column of entity.columns) {
        if (column.name in values) continue;
        values[column.name] = column.defaultValue === null
          ? null
          : (await query<Row>(`SELECT ${column.defaultValue} AS value`)).rows[0].value;
      }
      return values;
    },
    async insert(entity: EntityType, data: Row, predicate?: RecordPredicate) {
      const fields = Object.keys(data);
      if (predicate) {
        const filter = predicate(entity.table, 1);
        return (await query<Row>(
          `INSERT INTO ${quote(entity.table)} (${fields.map(quote).join(", ")})
SELECT ${fields.map(field => `${quote(entity.table)}.${quote(field)}`).join(", ")}
FROM jsonb_populate_record(NULL::${quote(entity.table)}, $1::jsonb) AS ${quote(entity.table)}
WHERE ${filter.sql} RETURNING *`,
          [recordJson(entity, data), ...filter.params],
        )).rows[0];
      }
      return (await query<Row>(
        `INSERT INTO ${quote(entity.table)} ${fields.length ? `(${fields.map(quote).join(", ")}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(", ")})` : "DEFAULT VALUES"} RETURNING *`,
        Object.values(data),
      )).rows[0];
    },
    async canUpdate(entity: EntityType, current: Row, data: Row, predicate: RecordPredicate) {
      const proposed = proposedQuery(entity, current, data, predicate);
      return (await query(`SELECT EXISTS (${proposed.sql}) AS allowed`, proposed.params)).rows[0].allowed === true;
    },
    async update(entity: EntityType, current: Row, data: Row, predicate?: RecordPredicate) {
      const fields = Object.keys(data);
      if (!fields.length) return predicate ? find(entity, current, predicate) : current;
      if (predicate) {
        const proposed = proposedQuery(entity, current, data, predicate);
        const key = keyWhere(entity, current, entity.table, 1);
        return (await query<Row>(
          `WITH "__proposed" AS (${proposed.sql})
UPDATE ${quote(entity.table)} SET ${fields.map(field => `${quote(field)} = "__proposed".${quote(field)}`).join(", ")}
FROM "__proposed"
WHERE ${key.sql}
RETURNING ${quote(entity.table)}.*`,
          proposed.params,
        )).rows[0];
      }
      const key = keyWhere(entity, current, entity.table, fields.length);
      return (await query<Row>(
        `UPDATE ${quote(entity.table)} SET ${fields.map((field, i) => `${quote(field)} = $${i + 1}`).join(", ")} WHERE ${key.sql} RETURNING *`,
        [...Object.values(data), ...key.params],
      )).rows[0];
    },
    async remove(entity: EntityType, row: Row, predicate?: RecordPredicate) {
      const key = keyWhere(entity, row);
      const filter = predicate?.(entity.table, key.params.length);
      return (await query<Row>(
        `DELETE FROM ${quote(entity.table)} WHERE ${key.sql}${filter ? ` AND (${filter.sql})` : ""} RETURNING *`,
        [...key.params, ...filter?.params ?? []],
      )).rows[0];
    },
  };
}

export type EntityRepository = ReturnType<typeof entityRepository>;
