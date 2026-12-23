import { type EntityType, type Row } from "../../app/domain";
import type { DbAdapter } from "../db/createDbAdapter";
import { quote } from "../db/postgres-schema";
import type { EntitySchema } from "../domain/entity-schema";

export type RecordPredicate = (alias: string, offset: number) => {
  sql: string;
  params: unknown[];
};

type PermissionPredicates = Record<"update" | "delete", RecordPredicate>;
export type RowWithPermissions = Row & {
  $permissions?: Record<"update" | "delete", boolean>;
};

export function entityRepository(adapter: DbAdapter, entitySchema: EntitySchema) {
  const { query, transaction } = adapter;

  function selectFields(
    entityType: EntityType,
    params: unknown[],
    permissions?: PermissionPredicates,
    alias = entityType.table,
    path: string[] = [],
  ): string {
    const fields = [`${quote(alias)}.*`];
    if (permissions) {
      const update = permissions.update(alias, params.length);
      params.push(...update.params);
      const remove = permissions.delete(alias, params.length);
      params.push(...remove.params);
      fields.push(`jsonb_build_object('update', COALESCE((${update.sql}), false), 'delete', COALESCE((${remove.sql}), false)) AS "$permissions"`);
    }

    const nextPath = [...path, entityType.table];
    for (const embedding of entityType.embeddings ?? []) {
      const embeddedType = entitySchema.getEntityTypeOrThrow(embedding.entityTypeName);
      if (nextPath.includes(embeddedType.table)) continue;
      const childAlias = alias === "__embedded" ? "__child" : "__embedded";
      const foreignKeys = embeddedType.foreignKeys
        .filter(fk => embedding.foreignKeys.includes(fk.id));
      const links = foreignKeys.map((fk) => {
        const columns = fk.columns.map((column, i) =>
          `${quote(childAlias)}.${quote(column)} = ${quote(alias)}.${quote(fk.targetColumns[i])}`);
        return `(${columns.join(" AND ")})`;
      }).join(" OR ");
      const childFields = selectFields(
        embeddedType,
        params,
        undefined,
        childAlias,
        nextPath,
      );
      const order = embeddedType.key.map(key => `${quote(childAlias)}.${quote(key)}`).join(", ");
      fields.push(`(SELECT COALESCE(json_agg("__embedded_row".*), '[]'::json)
        FROM (
          SELECT ${childFields}
          FROM ${quote(embeddedType.table)} AS ${quote(childAlias)}
          WHERE ${links}
          ORDER BY ${order}
        ) AS "__embedded_row") AS ${quote(embedding.field)}`);
    }
    return fields.join(", ");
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
    async find(
      entityType: EntityType,
      key: Row,
      where?: RecordPredicate,
      permissionsField?: PermissionPredicates,
    ): Promise<RowWithPermissions | undefined> {
      const keyFilter = keyWhere(entityType, key);
      const filter = where?.(entityType.table, keyFilter.params.length);
      const params = [...keyFilter.params, ...(filter?.params ?? [])];
      const fields = selectFields(entityType, params, permissionsField);
      const { rows } = await query<RowWithPermissions>(
        `SELECT ${fields} FROM ${quote(entityType.table)} WHERE ${keyFilter.sql}${filter ? ` AND (${filter.sql})` : ""}`,
        params,
      );
      return rows[0];
    },
    async list(
      entityType: EntityType,
      where: RecordPredicate,
      permissionsField?: PermissionPredicates,
    ): Promise<RowWithPermissions[]> {
      const filter = where(entityType.table, 0);
      const params = [...filter.params];
      const fields = selectFields(entityType, params, permissionsField);
      const { rows } = await query<RowWithPermissions>(
        `SELECT ${fields} ` +
        `FROM ${quote(entityType.table)} ` +
        `WHERE ${filter.sql} ` +
        `ORDER BY ${entityType.key.map(quote).join(", ")}`,
        params,
      );
      return rows;
    },
    async defaults(entityType: EntityType, data: Row) {
      const values = { ...data };
      const defaultValues = entityType.columns
        .filter(column => !(column.name in values))
        .map(async (column) => {
          if (column.defaultValue === null) {
            values[column.name] = null;
            return;
          }
          const { rows } = await query<Row>(`SELECT ${column.defaultValue} AS value`);
          values[column.name] = rows[0].value;
        });

      await Promise.all(defaultValues);
      return values;
    },
    async insert(entityType: EntityType, data: Row, where?: RecordPredicate) {
      const fields = entityFields(entityType, data);

      if (!fields.length) {
        throw new Error(`Cannot create entity of type "${entityType.name}" without actual record`);
      }

      if (where) {
        const filter = where(entityType.table, 1);
        const { rows } = await query<Row>(
          `INSERT INTO ${quote(entityType.table)} (${fields.map(quote).join(", ")}) ` +
          `SELECT ${fields.map(field => `${quote(entityType.table)}.${quote(field)}`).join(", ")} ` +
          `FROM jsonb_populate_record(NULL::${quote(entityType.table)}, $1::jsonb) AS ${quote(entityType.table)} ` +
          `WHERE ${filter.sql} ` +
          `RETURNING *`,
          [recordJson(entityType, data), ...filter.params],
        );
        return rows[0];
      }

      const { rows } = await query<Row>(
        `INSERT INTO ${quote(entityType.table)} ${fields.length ? `(${fields.map(quote).join(", ")}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(", ")})` : "DEFAULT VALUES"} RETURNING *`,
        fields.map(field => data[field]),
      );

      return rows[0];
    },
    async update(entityType: EntityType, current: Row, data: Row, predicate?: RecordPredicate) {
      const fields = entityFields(entityType, data);
      if (!fields.length) return current;

      const initialParamOffset = predicate ? 1 : fields.length;
      const key = keyWhere(entityType, current, entityType.table, initialParamOffset);
      let sql = `UPDATE ${quote(entityType.table)} ` +
        `SET ${fields.map((field, i) => `${quote(field)} = ${predicate ? `"__proposed".${quote(field)}` : `$${i + 1}`}`).join(", ")} ` +
        (predicate ? 'FROM "__proposed" ' : '') +
        `WHERE ${key.sql} ` +
        `RETURNING ${quote(entityType.table)}.*`;

      if (predicate) {
        const proposed = proposedQuery(entityType, current, data, predicate);
        const { rows } = await query<Row>(
          `WITH "__proposed" AS (${proposed.sql})\n${sql}`,
          proposed.params,
        );

        return rows[0];
      }

      const { rows } = await query<Row>(
        sql,
        [...fields.map(field => data[field]), ...key.params],
      );

      return rows[0];
    },
    async remove(entity: EntityType, row: Row, where?: RecordPredicate) {
      const key = keyWhere(entity, row);
      const filter = where?.(entity.table, key.params.length);
      const { rows } = await query<Row>(
        `DELETE FROM ${quote(entity.table)} WHERE ${key.sql}${filter ? ` AND (${filter.sql})` : ""} RETURNING *`,
        [...key.params, ...filter?.params ?? []],
      );
      return rows[0];
    },
  };
}

export type EntityRepository = ReturnType<typeof entityRepository>;

function keyWhere(entity: EntityType, key: Row, alias = entity.table, offset = 0) {
  if (entity.key.some(field => key[field] === undefined || key[field] === null)) {
    throw new Error("Missing record key.");
  }
  return {
    sql: entity.key.map((field, i) => `${quote(alias)}.${quote(field)} = $${offset + i + 1}`).join(" AND "),
    params: entity.key.map(field => key[field]),
  };
}

function recordJson(entityType: EntityType, data: Row) {
  const values = { ...data };
  for (const column of entityType.columns) {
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

function entityFields(entityType: EntityType, data: Row) {
  const knownColumns = new Set(entityType.columns.map(column => column.name));

  return Object.keys(data).filter(field => knownColumns.has(field));
}
