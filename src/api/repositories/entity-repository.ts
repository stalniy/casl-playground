import { HTTPException } from "hono/http-exception";
import type { DbAdapter } from "../db/createDbAdapter";
import { quote, type DataModel, type Entity, type Row } from "../db/model";

export type RecordPredicate = (alias: string, offset: number) => {
  sql: string;
  params: unknown[];
};

export function entityRepository(adapter: DbAdapter, model: DataModel) {
  const { query, transaction } = adapter;
  const entityFor = (name: string) => {
    const entity = model.entities.find(item => item.name === name || item.table === name);
    if (!entity) throw new HTTPException(400, { message: "Unknown entity." });
    return entity;
  };
  const keyWhere = (entity: Entity, key: Row, alias = entity.table, offset = 0) => {
    if (entity.key.some(field => key[field] === undefined || key[field] === null))
      throw new HTTPException(400, { message: "Missing record key." });
    return {
      sql: entity.key.map((field, i) => `${quote(alias)}.${quote(field)} = $${offset + i + 1}`).join(" AND "),
      params: entity.key.map(field => key[field]),
    };
  };
  const find = async (entity: Entity, key: Row, predicate?: RecordPredicate) => {
    const keyFilter = keyWhere(entity, key);
    const filter = predicate?.(entity.table, keyFilter.params.length);
    return (await query<Row>(
      `SELECT * FROM ${quote(entity.table)} WHERE ${keyFilter.sql}${filter ? ` AND (${filter.sql})` : ""}`,
      [...keyFilter.params, ...filter?.params ?? []],
    )).rows[0];
  };
  const proposedQuery = (
    entity: Entity,
    current: Row,
    data: Row,
    predicate: RecordPredicate,
  ) => {
    const key = keyWhere(entity, current, "__current", 1);
    const params: unknown[] = [JSON.stringify(data), ...key.params];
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
    entityFor,
    transaction,
    find,
    async list(entity: Entity, predicate?: RecordPredicate) {
      const filter = predicate?.(entity.table, 0);
      return (await query<Row>(
        `SELECT * FROM ${quote(entity.table)}${filter ? ` WHERE ${filter.sql}` : ""} ORDER BY ${entity.key.map(quote).join(", ")}`,
        filter?.params,
      )).rows;
    },
    async defaults(entity: Entity, data: Row) {
      const values = { ...data };
      for (const column of entity.columns) {
        if (column.name in values) continue;
        values[column.name] = column.defaultValue === null
          ? null
          : (await query<Row>(`SELECT ${column.defaultValue} AS value`)).rows[0].value;
      }
      return values;
    },
    async insert(entity: Entity, data: Row) {
      const fields = Object.keys(data);
      return (await query<Row>(
        `INSERT INTO ${quote(entity.table)} ${fields.length ? `(${fields.map(quote).join(", ")}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(", ")})` : "DEFAULT VALUES"} RETURNING *`,
        Object.values(data),
      )).rows[0];
    },
    async canUpdate(entity: Entity, current: Row, data: Row, predicate: RecordPredicate) {
      const proposed = proposedQuery(entity, current, data, predicate);
      return (await query(`SELECT EXISTS (${proposed.sql}) AS allowed`, proposed.params)).rows[0].allowed === true;
    },
    async update(entity: Entity, current: Row, data: Row, predicate?: RecordPredicate) {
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
    async remove(entity: Entity, row: Row, predicate?: RecordPredicate) {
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
