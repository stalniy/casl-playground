import type { SaveEntityInstruction, EmbeddedEntitySaveInstruction, EntityTypeMetadata, Identity, Row, CreateEntityInstruction, UpdateEntityInstruction } from "../../../app/domain";
import type { DbAdapter } from "../db/createDbAdapter";
import { quote } from "../db/quote";
import {
  hasRecordKey,
  validateUnchangedBindings,
  validateUnchangedKeys,
  type Entity,
  type EntityType,
} from "../../domain/EntitySchema";
import { failure, success, type DomainError, type Result } from "../../domain/result";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "../db/invalidDatabaseInput";
import type { PredicateUse } from "../../app/trace";

export type EntityPredicate = (alias: string, offset: number, use: PredicateUse) => {
  sql: string;
  params: unknown[];
};

type FieldPermissionAction = "read" | "update" | "create";
type PermissionPredicates = Partial<Record<FieldPermissionAction, EntityPermissionPredicate>> & {
  delete?: { allowed: EntityPredicate };
};
export type RowWithPermissions = Row & {
  $permissions?: Partial<Record<FieldPermissionAction, {
    allowed: boolean;
    defaultFieldAllowed: boolean;
    fields: Record<string, boolean>;
  }>> & { delete?: boolean };
};

export interface EntityPermissionPredicate {
  allowed: EntityPredicate;
  fieldAllowanceByDefault: EntityPredicate;
  fieldGroups: Array<{
    fields: string[];
    allowed: EntityPredicate;
  }>;
}

export class EntityRepository {
  readonly #db: DbAdapter;

  constructor(db: DbAdapter) {
    this.#db = db;
  }

  async find(
    entityType: EntityType,
    key: Row,
    where?: EntityPredicate,
    permissionsField?: PermissionPredicates,
  ): Promise<Entity<RowWithPermissions> | undefined> {
    const metadata = entityType.metadata;
    const keyFilter = keyWhere(metadata, key);
    const filter = where?.(metadata.table, keyFilter.params.length, { clause: "WHERE" });
    const params = [...keyFilter.params, ...(filter?.params ?? [])];
    const fields = selectFields(entityType, params, permissionsField);
    const { rows } = await this.#db.query<RowWithPermissions>(
      `SELECT ${fields} FROM ${quote(metadata.table)} WHERE ${keyFilter.sql}${filter ? ` AND (${filter.sql})` : ""}`,
      params,
    );
    return firstEntity(entityType, rows);
  }

  async list(
    entityType: EntityType,
    where: EntityPredicate,
    permissionsField?: PermissionPredicates,
    columnFilters: [string, string[]][] = [],
  ): Promise<Entity<RowWithPermissions>[]> {
    const metadata = entityType.metadata;
    const filter = where(metadata.table, 0, { clause: "WHERE" });
    const params = [...filter.params];
    const predicates = [`(${filter.sql})`];
    for (const [column, values] of columnFilters) {
      const placeholders = values.map((_, index) => `$${params.length + index + 1}`);
      params.push(...values);
      predicates.push(`${quote(metadata.table)}.${quote(column)} IN (${placeholders.join(", ")})`);
    }
    const fields = selectFields(entityType, params, permissionsField);
    const { rows } = await this.#db.query<RowWithPermissions>(
      `SELECT ${fields} `
      + `FROM ${quote(metadata.table)} `
      + `WHERE ${predicates.join(" AND ")} `
      + `ORDER BY ${metadata.key.map(quote).join(", ")}`,
      params,
    );
    return rows.map(props => ({ type: entityType, props }));
  }

  async create(
    entityType: EntityType,
    data: Row,
    where?: EntityPredicate,
  ): Promise<Entity | undefined> {
    const metadata = entityType.metadata;
    const fields = entityType.pickEntityFields(data);

    if (where) {
      const filter = where(metadata.table, 1, { clause: "WHERE", row: "proposed" });
      const columns = metadata.columns.map(column => quote(column.name));
      const proposed = metadata.columns.map((column) => {
        const name = quote(column.name);
        return fields.includes(column.name)
          ? `"__supplied".${name}`
          : `(${column.defaultValue ?? "NULL"})::${column.type} AS ${name}`;
      });
      const { rows } = await this.#db.query<Row>(
        `INSERT INTO ${quote(metadata.table)} (${columns.join(", ")}) `
        + `SELECT ${columns.map(column => `${quote(metadata.table)}.${column}`).join(", ")} `
        + `FROM (SELECT ${proposed.join(", ")} `
        + `FROM jsonb_populate_record(NULL::${quote(metadata.table)}, $1::jsonb) AS "__supplied") AS ${quote(metadata.table)} `
        + `WHERE ${filter.sql} `
        + `RETURNING *`,
        [recordJson(metadata, data), ...filter.params],
      );
      return firstEntity(entityType, rows);
    }

    const { rows } = await this.#db.query<Row>(
      `INSERT INTO ${quote(metadata.table)} ${fields.length ? `(${fields.map(quote).join(", ")}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(", ")})` : "DEFAULT VALUES"} RETURNING *`,
      fields.map(field => data[field]),
    );

    return firstEntity(entityType, rows);
  }

  async update(
    entityType: EntityType,
    current: Row,
    data: Row,
    predicate?: EntityPredicate,
  ): Promise<Entity | undefined> {
    const metadata = entityType.metadata;
    const fields = entityType.pickEntityFields(data);
    if (!fields.length) return { type: entityType, props: current };

    const initialParamOffset = predicate ? 1 : fields.length;
    const key = keyWhere(metadata, current, metadata.table, initialParamOffset);
    const sql = `UPDATE ${quote(metadata.table)} `
      + `SET ${fields.map((field, i) => `${quote(field)} = ${predicate ? `"__proposed".${quote(field)}` : `$${i + 1}`}`).join(", ")} `
      + (predicate ? "FROM \"__proposed\" " : "")
      + `WHERE ${key.sql} `
      + `RETURNING ${quote(metadata.table)}.*`;

    if (predicate) {
      const proposed = proposedQuery(metadata, current, data, predicate);
      const { rows } = await this.#db.query<Row>(
        `WITH "__proposed" AS (${proposed.sql})\n${sql}`,
        proposed.params,
      );

      return firstEntity(entityType, rows);
    }

    const { rows } = await this.#db.query<Row>(
      sql,
      [...fields.map(field => data[field]), ...key.params],
    );

    return firstEntity(entityType, rows);
  }

  async remove(
    entityType: EntityType,
    row: Row,
    where?: EntityPredicate,
  ): Promise<Entity | undefined> {
    const entity = entityType.metadata;
    const key = keyWhere(entity, row);
    const filter = where?.(entity.table, key.params.length, { clause: "WHERE" });
    const { rows } = await this.#db.query<Row>(
      `DELETE FROM ${quote(entity.table)} WHERE ${key.sql}${filter ? ` AND (${filter.sql})` : ""} RETURNING *`,
      [...key.params, ...filter?.params ?? []],
    );
    return firstEntity(entityType, rows);
  }

  async createAggregateRoot(
    entityType: EntityType,
    createInstruction: CreateEntityInstruction,
    user?: Identity,
    where?: EntityPredicate,
    fieldPredicates: EntityPredicate[] = [],
  ): Promise<Result<Entity, DomainError>> {
    return this.#db.transaction(async (dbInTx) => {
      const metadata = entityType.metadata;
      const validation = validateSaveEntityInstruction(entityType, createInstruction);
      if (!validation.ok) return validation;
      const records = dbInTx.getRepository("Entity");
      const supplied = entityType.withBoundValues(createInstruction.data ?? {}, user);
      if (!supplied.ok) return supplied;
      const insertWhere = combinePredicates(where, fieldPredicates);
      const created = await records.create(entityType, supplied.value, insertWhere);
      const root = created && await records.find(created.type, created.props, where);
      if (!root) return failure("denied", `${metadata.name}: Record unavailable.`);
      const bindings = validateUnchangedBindings(metadata, supplied.value, root.props);
      if (!bindings.ok) return bindings;
      const children = await saveChildren(records, root, createInstruction, user);
      if (!children.ok) return children;
      const saved = await records.find(root.type, root.props);
      if (!saved) return failure("invalid", `${metadata.name}: Record unavailable.`);
      const finalBindings = validateUnchangedBindings(metadata, supplied.value, saved.props);
      if (!finalBindings.ok) return finalBindings;
      return success(saved);
    }).catch(error => invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.dataChange));
  }

  async updateAggregateRoot(
    entityType: EntityType,
    updateInstruction: UpdateEntityInstruction,
    user?: Identity,
    where?: EntityPredicate,
    fieldPredicates: EntityPredicate[] = [],
  ): Promise<Result<Entity, DomainError>> {
    return await this.#db.transaction(async (dbInTx) => {
      const metadata = entityType.metadata;
      const validation = validateSaveEntityInstruction(entityType, updateInstruction);
      if (!validation.ok) return validation;
      const records = dbInTx.getRepository("Entity");
      const updateWhere = combinePredicates(where, fieldPredicates);
      const current = await records.find(entityType, updateInstruction.key, updateWhere);
      if (!current) return failure("denied", `${metadata.name}: Record unavailable.`);
      const supplied = updateInstruction.data ?? {};
      const keys = validateUnchangedKeys(metadata, current.props, supplied, false);
      if (!keys.ok) return keys;
      const bindings = validateUnchangedBindings(metadata, current.props, supplied);
      if (!bindings.ok) return bindings;
      const data = entityType.getUpdateSchema(false).parse(supplied) as Row;
      const updated = await records.update(current.type, current.props, data, updateWhere);
      const root = Object.keys(data).length && updated
        ? await records.find(updated.type, updated.props, where)
        : updated;
      if (!root) return failure("denied", `${metadata.name}: Record unavailable.`);
      const updatedKeys = validateUnchangedKeys(metadata, current.props, root.props, false);
      if (!updatedKeys.ok) return updatedKeys;
      const updatedBindings = validateUnchangedBindings(metadata, current.props, root.props);
      if (!updatedBindings.ok) return updatedBindings;
      const children = await saveChildren(records, root, updateInstruction, user);
      if (!children.ok) return children;
      const saved = await records.find(root.type, root.props);
      if (!saved) return failure("invalid", `${metadata.name}: Record unavailable.`);
      const finalBindings = validateUnchangedBindings(metadata, current.props, saved.props);
      if (!finalBindings.ok) return finalBindings;
      return success(saved);
    }).catch(error => invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.dataChange));
  }
}

function firstEntity<T extends Row>(type: EntityType, [props]: T[]): Entity<T> | undefined {
  return props === undefined ? undefined : { type, props };
}

function combinePredicates(
  where: EntityPredicate | undefined,
  fieldPredicates: EntityPredicate[],
): EntityPredicate | undefined {
  if (!fieldPredicates.length) return where;
  const predicates = where ? [where, ...fieldPredicates] : fieldPredicates;
  return (alias, offset, use) => {
    const params: unknown[] = [];
    const conditions = predicates.map((predicate) => {
      const condition = predicate(alias, offset + params.length, use);
      params.push(...condition.params);
      return `(${condition.sql})`;
    });
    return { sql: conditions.join(" AND "), params };
  };
}

function selectFields(
  entityType: EntityType,
  params: unknown[],
  permissions?: PermissionPredicates,
  alias = entityType.metadata.table,
  path: string[] = [],
): string {
  const metadata = entityType.metadata;
  const fields = [`${quote(alias)}.*`];
  if (permissions) {
    const entries = Object.entries(permissions).map(([action, permission]) => {
      const hasFieldPermissions = "fieldGroups" in permission;
      const sharesDefault = hasFieldPermissions
        && permission.fieldAllowanceByDefault === permission.allowed;
      const allowed = permission.allowed(alias, params.length, {
        clause: "SELECT",
        permission: !hasFieldPermissions ? "action" : sharesDefault ? "allowed-and-default" : "allowed",
      });
      params.push(...allowed.params);
      const allowedSql = `COALESCE((${allowed.sql}), false)`;
      if (!hasFieldPermissions) return `'${action}', ${allowedSql}`;

      const defaultField = sharesDefault
        ? allowed
        : permission.fieldAllowanceByDefault(alias, params.length, {
            clause: "SELECT",
            permission: "defaultFieldAllowed",
          });
      if (defaultField !== allowed) params.push(...defaultField.params);
      const overrides = permission.fieldGroups.map(({ fields, allowed: predicate }) => {
        const condition = predicate(alias, params.length, {
          clause: "SELECT",
          permission: "fields",
        });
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

  const nextPath = [...path, metadata.table];
  for (const embedding of metadata.embeddings ?? []) {
    const child = entityType.resolveEmbeddedType(embedding);
    const childMetadata = child.metadata;
    if (nextPath.includes(childMetadata.table)) continue;
    const childAlias = alias === "__embedded" ? "__child" : "__embedded";
    const foreignKeys = childMetadata.foreignKeys
      .filter(fk => embedding.foreignKeys.includes(fk.id));
    const links = foreignKeys.map((fk) => {
      const columns = fk.columns.map((column, i) =>
        `${quote(childAlias)}.${quote(column)} = ${quote(alias)}.${quote(fk.targetColumns[i])}`);
      return `(${columns.join(" AND ")})`;
    }).join(" OR ");
    const childFields = selectFields(
      child,
      params,
      undefined,
      childAlias,
      nextPath,
    );
    const order = childMetadata.key.map(key => `${quote(childAlias)}.${quote(key)}`).join(", ");
    fields.push(`(SELECT COALESCE(json_agg("__embedded_row".*), '[]'::json)
        FROM (
          SELECT ${childFields}
          FROM ${quote(childMetadata.table)} AS ${quote(childAlias)}
          WHERE ${links}
          ORDER BY ${order}
        ) AS "__embedded_row") AS ${quote(embedding.field)}`);
  }
  return fields.join(", ");
}

const proposedQuery = (
  entity: EntityTypeMetadata,
  current: Row,
  data: Row,
  predicate: EntityPredicate,
) => {
  const key = keyWhere(entity, current, "__current", 1);
  const params: unknown[] = [recordJson(entity, data), ...key.params];
  const before = predicate("__current", params.length, { clause: "WHERE", row: "current" });
  params.push(...before.params);
  const after = predicate(entity.table, params.length, { clause: "WHERE", row: "proposed" });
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
  entityType: EntityType,
  draft: SaveEntityInstruction,
) {
  const metadata = entityType.metadata;
  const operations = [];
  for (const childDraft of draft.children ?? []) {
    const embedding = metadata.embeddings?.find(item =>
      item.field === childDraft.field && item.foreignKeys.includes(childDraft.foreignKey));
    const child = embedding
      ? entityType.resolveEmbeddedType(embedding)
      : undefined;
    const fk = child?.metadata.foreignKeys.find(item =>
      item.id === childDraft.foreignKey && item.target === metadata.table);
    if (!child || !fk) {
      return failure("invalid", `Invalid embedding for field ${childDraft.field} with foreign key ${childDraft.foreignKey} on ${metadata.name}.`);
    }
    operations.push({ child, fk, operations: childDraft.operations });
  }
  return success(operations);
}

function validateSaveEntityInstruction(
  entityType: EntityType,
  draft: EmbeddedEntitySaveInstruction,
): Result<void, DomainError> {
  const metadata = entityType.metadata;
  if (draft.action !== "create" && !hasRecordKey(metadata, draft.key)) {
    return failure("invalid", "Missing record key.");
  }
  if (draft.action === "delete") return success(undefined);
  const result = entityType.getValidationSchema().safeParse(draft.data ?? {});
  if (!result.success) {
    return failure("invalid", `${metadata.name}: ${result.error.issues.map(issue => issue.message).join(", ")}`);
  }
  const children = resolveEmbeddedOperations(entityType, draft);
  if (!children.ok) return children;
  for (const { child, operations } of children.value) {
    for (const operation of operations) {
      if (draft.action === "create" && operation.action !== "create") {
        return failure("invalid", "New records can only contain new embedded records.");
      }
      const validation = validateSaveEntityInstruction(child, operation);
      if (!validation.ok) return validation;
    }
  }
  return success(undefined);
}

async function saveChildren(
  repo: Pick<EntityRepository, "create" | "find" | "update" | "remove">,
  parent: Entity,
  draft: SaveEntityInstruction,
  user?: Identity,
): Promise<Result<void, DomainError>> {
  const children = resolveEmbeddedOperations(parent.type, draft);
  if (!children.ok) return children;
  for (const { child, fk, operations } of children.value) {
    const childMetadata = child.metadata;
    const values = fk.targetColumns.map(column => parent.props[column]);
    const link: EntityPredicate = (alias, offset) => ({
      sql: fk.columns.map((column, i) =>
        `${quote(alias)}.${quote(column)} = $${offset + i + 1}`).join(" AND "),
      params: values,
    });
    for (const operation of operations) {
      const unavailable = () => failure("invalid", `${childMetadata.name}: Record unavailable.`);
      if (values.some(value => value == null)) return unavailable();
      if (operation.action === "delete") {
        if (!await repo.remove(child, operation.key, link)) return unavailable();
        continue;
      }
      let saved: Entity | undefined;
      let current: Entity | undefined;
      let expected: Row;
      if (operation.action === "create") {
        const supplied = child.withBoundValues(operation.data ?? {}, user);
        if (!supplied.ok) return supplied;
        const parentValues = Object.fromEntries(fk.columns.map((column, i) => [column, values[i]]));
        const bindings = validateUnchangedBindings(childMetadata, supplied.value, parentValues);
        if (!bindings.ok) return bindings;
        const data = { ...supplied.value, ...parentValues };
        expected = data;
        saved = await repo.create(child, data, link);
      }
      else {
        current = await repo.find(child, operation.key, link);
        if (!current) return unavailable();
        const { type, props } = current;
        expected = props;
        const keys = validateUnchangedKeys(childMetadata, props, operation.data ?? {}, true);
        if (!keys.ok) return keys;
        const bindings = validateUnchangedBindings(childMetadata, props, operation.data ?? {});
        if (!bindings.ok) return bindings;
        const data = child.getUpdateSchema(true).parse(operation.data ?? {}) as Row;
        saved = await repo.update(type, props, data, link);
      }
      if (!saved) return unavailable();
      const linked = await repo.find(saved.type, saved.props, link);
      if (!linked) return unavailable();
      if (current) {
        const keys = validateUnchangedKeys(childMetadata, current.props, linked.props, true);
        if (!keys.ok) return keys;
      }
      const bindings = validateUnchangedBindings(childMetadata, expected, linked.props);
      if (!bindings.ok) return bindings;
      const nested = await saveChildren(repo, linked, operation, user);
      if (!nested.ok) return nested;
    }
  }
  return success(undefined);
}

function keyWhere(entity: EntityTypeMetadata, key: Row, alias = entity.table, offset = 0) {
  if (!hasRecordKey(entity, key)) {
    throw new Error("Missing record key.");
  }
  return {
    sql: entity.key.map((field, i) => `${quote(alias)}.${quote(field)} = $${offset + i + 1}`).join(" AND "),
    params: entity.key.map(field => key[field]),
  };
}

const JSON_TYPES = new Set(["json", "jsonb"]);
function recordJson(metadata: EntityTypeMetadata, data: Row) {
  const values = { ...data };
  for (const column of metadata.columns) {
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
