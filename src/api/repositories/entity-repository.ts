import type { SaveEntityInstruction, EmbeddedEntitySaveInstruction, EntityType, Identity, Row, CreateEntityInstruction } from "../../app/domain";
import type { DbAdapter } from "../db/createDbAdapter";
import { quote } from "../db/postgres-schema";
import {
  assertUnchangedBindings,
  assertUnchangedKeys,
  type EntitySchema,
} from "../domain/entity-schema";

export type RecordPredicate = (alias: string, offset: number) => {
  sql: string;
  params: unknown[];
};

type FieldPermissionAction = "read" | "update" | "create";
type PermissionPredicates = Partial<Record<FieldPermissionAction, {
  allowed: RecordPredicate;
  defaultFieldAllowed: RecordPredicate;
  fieldGroups: { fields: string[]; predicate: RecordPredicate }[];
}>> & { delete?: { allowed: RecordPredicate } };
export type RowWithPermissions = Row & {
  $permissions?: Partial<Record<FieldPermissionAction, {
    allowed: boolean;
    defaultFieldAllowed: boolean;
    fields: Record<string, boolean>;
  }>> & { delete?: boolean };
};

export class AggregateRootUnavailableError extends Error {
  constructor(entityType: EntityType) {
    super(`${entityType.name}: Record unavailable.`);
    this.name = "AggregateRootUnavailableError";
  }
}

export function entityRepository(db: DbAdapter, entitySchema: EntitySchema, user?: Identity) {
  return {
    async find(
      entityType: EntityType,
      key: Row,
      where?: RecordPredicate,
      permissionsField?: PermissionPredicates,
    ): Promise<RowWithPermissions | undefined> {
      const keyFilter = keyWhere(entityType, key);
      const filter = where?.(entityType.table, keyFilter.params.length);
      const params = [...keyFilter.params, ...(filter?.params ?? [])];
      const fields = selectFields(entitySchema, entityType, params, permissionsField);
      const { rows } = await db.query<RowWithPermissions>(
        `SELECT ${fields} FROM ${quote(entityType.table)} WHERE ${keyFilter.sql}${filter ? ` AND (${filter.sql})` : ""}`,
        params,
      );
      return rows[0];
    },
    async list(
      entityType: EntityType,
      where: RecordPredicate,
      permissionsField?: PermissionPredicates,
      columnFilters: [string, string[]][] = [],
    ): Promise<RowWithPermissions[]> {
      const filter = where(entityType.table, 0);
      const params = [...filter.params];
      const predicates = [`(${filter.sql})`];
      for (const [column, values] of columnFilters) {
        const placeholders = values.map((_, index) => `$${params.length + index + 1}`);
        params.push(...values);
        predicates.push(`${quote(entityType.table)}.${quote(column)} IN (${placeholders.join(", ")})`);
      }
      const fields = selectFields(entitySchema, entityType, params, permissionsField);
      const { rows } = await db.query<RowWithPermissions>(
        `SELECT ${fields} `
        + `FROM ${quote(entityType.table)} `
        + `WHERE ${predicates.join(" AND ")} `
        + `ORDER BY ${entityType.key.map(quote).join(", ")}`,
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
          const { rows } = await db.query<Row>(`SELECT ${column.defaultValue} AS value`);
          values[column.name] = rows[0].value;
        });

      await Promise.all(defaultValues);
      return values;
    },
    async create(entityType: EntityType, data: Row, where?: RecordPredicate) {
      const fields = entitySchema.pickEntityFields(entityType, data);

      if (where) {
        const filter = where(entityType.table, 1);
        const columns = entityType.columns.map(column => quote(column.name));
        const proposed = entityType.columns.map((column) => {
          const name = quote(column.name);
          return fields.includes(column.name)
            ? `"__supplied".${name}`
            : `(${column.defaultValue ?? "NULL"})::${column.type} AS ${name}`;
        });
        const { rows } = await db.query<Row>(
          `INSERT INTO ${quote(entityType.table)} (${columns.join(", ")}) `
          + `SELECT ${columns.map(column => `${quote(entityType.table)}.${column}`).join(", ")} `
          + `FROM (SELECT ${proposed.join(", ")} `
          + `FROM jsonb_populate_record(NULL::${quote(entityType.table)}, $1::jsonb) AS "__supplied") AS ${quote(entityType.table)} `
          + `WHERE ${filter.sql} `
          + `RETURNING *`,
          [recordJson(entityType, data), ...filter.params],
        );
        return rows[0];
      }

      const { rows } = await db.query<Row>(
        `INSERT INTO ${quote(entityType.table)} ${fields.length ? `(${fields.map(quote).join(", ")}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(", ")})` : "DEFAULT VALUES"} RETURNING *`,
        fields.map(field => data[field]),
      );

      return rows[0];
    },
    async update(entityType: EntityType, current: Row, data: Row, predicate?: RecordPredicate) {
      const fields = entitySchema.pickEntityFields(entityType, data);
      if (!fields.length) return current;

      const initialParamOffset = predicate ? 1 : fields.length;
      const key = keyWhere(entityType, current, entityType.table, initialParamOffset);
      const sql = `UPDATE ${quote(entityType.table)} `
        + `SET ${fields.map((field, i) => `${quote(field)} = ${predicate ? `"__proposed".${quote(field)}` : `$${i + 1}`}`).join(", ")} `
        + (predicate ? "FROM \"__proposed\" " : "")
        + `WHERE ${key.sql} `
        + `RETURNING ${quote(entityType.table)}.*`;

      if (predicate) {
        const proposed = proposedQuery(entityType, current, data, predicate);
        const { rows } = await db.query<Row>(
          `WITH "__proposed" AS (${proposed.sql})\n${sql}`,
          proposed.params,
        );

        return rows[0];
      }

      const { rows } = await db.query<Row>(
        sql,
        [...fields.map(field => data[field]), ...key.params],
      );

      return rows[0];
    },
    async remove(entity: EntityType, row: Row, where?: RecordPredicate) {
      const key = keyWhere(entity, row);
      const filter = where?.(entity.table, key.params.length);
      const { rows } = await db.query<Row>(
        `DELETE FROM ${quote(entity.table)} WHERE ${key.sql}${filter ? ` AND (${filter.sql})` : ""} RETURNING *`,
        [...key.params, ...filter?.params ?? []],
      );
      return rows[0];
    },

    async createAggregateRoot(
      entityType: EntityType,
      createInstruction: CreateEntityInstruction,
      where?: RecordPredicate,
      fieldPredicates: RecordPredicate[] = [],
    ): Promise<Row> {
      return db.transaction(async (dbInTx) => {
        validateSaveEntityInstruction(entitySchema, entityType, createInstruction);
        const records = entityRepository(dbInTx, entitySchema, user);
        const supplied = entitySchema.withBoundValues(
          entityType,
          createInstruction.data ?? {},
          user,
        );
        const insertWhere = combinePredicates(where, fieldPredicates);
        const created = await records.create(entityType, supplied, insertWhere);
        const root = created && await records.find(entityType, created, where);
        if (!root) throw new AggregateRootUnavailableError(entityType);
        assertUnchangedBindings(entityType, supplied, root);
        await saveChildren(records, entitySchema, entityType, root, createInstruction, user);
        const saved = await records.find(entityType, root);
        if (!saved) throw new Error(`${entityType.name}: Record unavailable.`);
        assertUnchangedBindings(entityType, supplied, saved);
        return saved;
      });
    },

    async updateAggregateRoot(
      entityType: EntityType,
      draft: SaveEntityInstruction,
      where?: RecordPredicate,
      fieldPredicates: RecordPredicate[] = [],
    ): Promise<Row> {
      return db.transaction(async (dbInTx) => {
        if (draft.action !== "update") throw new Error("Expected an update draft.");
        validateSaveEntityInstruction(entitySchema, entityType, draft);
        const records = entityRepository(dbInTx, entitySchema, user);
        const updateWhere = combinePredicates(where, fieldPredicates);
        const current = await records.find(entityType, draft.key, updateWhere);
        if (!current) throw new AggregateRootUnavailableError(entityType);
        assertUnchangedKeys(entityType, current, draft.data ?? {}, false);
        assertUnchangedBindings(entityType, current, draft.data ?? {});
        const data = entitySchema.getUpdateSchema(entityType, false).parse(draft.data ?? {}) as Row;
        const updated = await records.update(entityType, current, data, updateWhere);
        const root = Object.keys(data).length && updated
          ? await records.find(entityType, updated, where)
          : updated;
        if (!root) {
          throw new AggregateRootUnavailableError(entityType);
        }
        assertUnchangedKeys(entityType, current, root, false);
        assertUnchangedBindings(entityType, current, root);
        await saveChildren(records, entitySchema, entityType, root, draft, user);
        const saved = await records.find(entityType, root);
        if (!saved) throw new Error(`${entityType.name}: Record unavailable.`);
        assertUnchangedBindings(entityType, current, saved);
        return saved;
      });
    },
  };
}

export type EntityRepository = ReturnType<typeof entityRepository>;

function combinePredicates(
  where: RecordPredicate | undefined,
  fieldPredicates: RecordPredicate[],
): RecordPredicate | undefined {
  if (!fieldPredicates.length) return where;
  const predicates = where ? [where, ...fieldPredicates] : fieldPredicates;
  return (alias, offset) => {
    const params: unknown[] = [];
    const conditions = predicates.map((predicate) => {
      const condition = predicate(alias, offset + params.length);
      params.push(...condition.params);
      return `(${condition.sql})`;
    });
    return { sql: conditions.join(" AND "), params };
  };
}

function selectFields(
  entitySchema: EntitySchema,
  entityType: EntityType,
  params: unknown[],
  permissions?: PermissionPredicates,
  alias = entityType.table,
  path: string[] = [],
): string {
  const fields = [`${quote(alias)}.*`];
  if (permissions) {
    const entries = Object.entries(permissions).map(([action, permission]) => {
      const allowed = permission.allowed(alias, params.length);
      params.push(...allowed.params);
      const allowedSql = `COALESCE((${allowed.sql}), false)`;
      if (!("fieldGroups" in permission)) return `'${action}', ${allowedSql}`;

      const defaultField = permission.defaultFieldAllowed === permission.allowed
        ? allowed
        : permission.defaultFieldAllowed(alias, params.length);
      if (defaultField !== allowed) params.push(...defaultField.params);
      const overrides = permission.fieldGroups.map(({ fields, predicate }) => {
        const condition = predicate(alias, params.length);
        params.push(...condition.params, fields);
        return `($${params.length}::text[], COALESCE((${condition.sql}), false))`;
      });
      const granted = overrides.length
        ? `(SELECT jsonb_object_agg(field, allowed) FROM (VALUES ${overrides.join(", ")}) AS "__field_permissions"(fields, allowed) CROSS JOIN LATERAL unnest("__field_permissions".fields) AS "__permission_field"(field))`
        : "'{}'::jsonb";
      return `'${action}', jsonb_build_object('allowed', ${allowedSql}, 'defaultFieldAllowed', COALESCE((${defaultField.sql}), false), 'fields', ${granted})`;
    });
    fields.push(`jsonb_build_object(${entries.join(", ")}) AS "$permissions"`);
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
      entitySchema,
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

function resolveEmbeddedOperations(
  entitySchema: EntitySchema,
  entityType: EntityType,
  draft: SaveEntityInstruction,
) {
  if (!draft.children) return [];

  return draft.children.map((childDraft) => {
    const embedding = entityType.embeddings?.find(item =>
      item.field === childDraft.field && item.foreignKeys.includes(childDraft.foreignKey));
    const child = embedding
      ? entitySchema.getEntityTypeOrThrow(embedding.entityTypeName)
      : undefined;
    const fk = child?.foreignKeys.find(item =>
      item.id === childDraft.foreignKey && item.target === entityType.table);
    if (!child || !fk) {
      throw new Error(`Invalid embedding for field ${childDraft.field} with foreign key ${childDraft.foreignKey} on ${entityType.name}.`);
    }
    return { child, fk, operations: childDraft.operations };
  });
}

function validateSaveEntityInstruction(
  entitySchema: EntitySchema,
  entityType: EntityType,
  draft: EmbeddedEntitySaveInstruction,
) {
  if (draft.action !== "create") keyWhere(entityType, draft.key);
  if (draft.action === "delete") return;
  const result = entitySchema.getValidationSchema(entityType).safeParse(draft.data ?? {});
  if (!result.success) {
    throw new Error(`${entityType.name}: ${result.error.issues.map(issue => issue.message).join(", ")}`);
  }
  for (const { child, operations } of resolveEmbeddedOperations(entitySchema, entityType, draft)) {
    for (const operation of operations) {
      if (draft.action === "create" && operation.action !== "create") {
        throw new Error("New records can only contain new embedded records.");
      }
      validateSaveEntityInstruction(entitySchema, child, operation);
    }
  }
}

async function saveChildren(
  repo: Pick<EntityRepository, "create" | "find" | "update" | "remove">,
  entitySchema: EntitySchema,
  entityType: EntityType,
  parent: Row,
  draft: SaveEntityInstruction,
  user?: Identity,
) {
  const children = resolveEmbeddedOperations(entitySchema, entityType, draft);
  for (const { child, fk, operations } of children) {
    const values = fk.targetColumns.map(column => parent[column]);
    const link: RecordPredicate = (alias, offset) => ({
      sql: fk.columns.map((column, i) =>
        `${quote(alias)}.${quote(column)} = $${offset + i + 1}`).join(" AND "),
      params: values,
    });
    for (const operation of operations) {
      const unavailable = () => new Error(`${child.name}: Record unavailable.`);
      if (values.some(value => value == null)) throw unavailable();
      if (operation.action === "delete") {
        if (!await repo.remove(child, operation.key, link)) throw unavailable();
        continue;
      }
      let row: Row | undefined;
      let current: Row | undefined;
      let expected: Row;
      if (operation.action === "create") {
        const supplied = entitySchema.withBoundValues(child, operation.data ?? {}, user);
        const parentValues = Object.fromEntries(fk.columns.map((column, i) => [column, values[i]]));
        assertUnchangedBindings(child, supplied, parentValues);
        const data = { ...supplied, ...parentValues };
        expected = data;
        row = await repo.create(child, data, link);
      }
      else {
        current = await repo.find(child, operation.key, link);
        if (!current) throw unavailable();
        expected = current;
        assertUnchangedKeys(child, current, operation.data ?? {}, true);
        assertUnchangedBindings(child, current, operation.data ?? {});
        const data = entitySchema.getUpdateSchema(child, true).parse(operation.data ?? {}) as Row;
        row = await repo.update(child, current, data, link);
      }
      if (!row) throw unavailable();
      const linked = await repo.find(child, row, link);
      if (!linked) throw unavailable();
      if (current) assertUnchangedKeys(child, current, linked, true);
      assertUnchangedBindings(child, expected, linked);
      await saveChildren(repo, entitySchema, child, linked, operation, user);
    }
  }
}

function keyWhere(entity: EntityType, key: Row, alias = entity.table, offset = 0) {
  if (entity.key.some(field => key[field] === undefined || key[field] === null)) {
    throw new Error("Missing record key.");
  }
  return {
    sql: entity.key.map((field, i) => `${quote(alias)}.${quote(field)} = $${offset + i + 1}`).join(" AND "),
    params: entity.key.map(field => key[field]),
  };
}

const JSON_TYPES = new Set(["json", "jsonb"]);
function recordJson(entityType: EntityType, data: Row) {
  const values = { ...data };
  for (const column of entityType.columns) {
    const value = values[column.name];
    if (JSON_TYPES.has(column.type) && typeof value === "string")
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
