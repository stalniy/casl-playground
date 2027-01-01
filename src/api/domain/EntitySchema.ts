import { invalidInput } from "./errors.ts";
import { failure, success, type Result } from "./result.ts";
import { z } from "zod";
import type {
  Column,
  ColumnType,
  EmbeddedEntitySaveInstruction,
  EntityTypeMetadata,
  ForeignKey,
  Identity,
  Row,
  Value,
} from "../../app/domain.ts";

export type { EntityType };

export type LoadedColumn = Column & { postgresType: string; seedChoices?: string[] };
export type LoadedEntityTypeMetadata = Omit<EntityTypeMetadata, "columns"> & { columns: LoadedColumn[] };

const EXPECTED_USER_COLUMNS: ReadonlyArray<keyof Identity> = ["id", "name", "role", "tenantId"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validatePlaygroundEntityTypes(
  entityTypes: readonly EntityTypeMetadata[],
) {
  const withoutPrimaryKey = entityTypes.find(entity => !entity.key.length);
  if (withoutPrimaryKey) {
    const { table } = withoutPrimaryKey;
    return failure(invalidInput({
      code: "primary_key_required",
      table,
      message: `Table ${table} requires a primary key.`,
    }));
  }

  const uniqueEntityTypesNames = new Set(entityTypes.map(entity => entity.name));
  if (uniqueEntityTypesNames.size !== entityTypes.length) {
    return failure(invalidInput({ code: "entity_name_collision", message: "Entity table names must resolve to distinct entity names." }));
  }
  const users = entityTypes.find(entity => entity.table === "users");
  if (
    !users || users.key.length !== 1 || users.key[0] !== "id"
    || !EXPECTED_USER_COLUMNS.every(field => users.columns.some(column => column.name === field))
  ) {
    return failure(invalidInput({
      code: "incompatible_users_table_structure",
      message: "The built-in users table must retain its identity fields and primary key.",
    }));
  }
  return success(undefined);
}

export async function validateSoleIdPrimaryKeyDefault<E>(
  { table, postgresType, defaultValue }: Pick<LoadedColumn, "postgresType" | "defaultValue"> & { table: string },
  sampleDefault: (expression: string) => Promise<Result<{
    first: string | null;
    second: string | null;
  }, E>>,
) {
  const message = `${table}.id must be text with a UUID-generating default.`;
  if (!["text", "character varying"].includes(postgresType) || !defaultValue) {
    return failure(invalidInput({ code: "invalid_id_default", table, message }));
  }
  const sample = await sampleDefault(defaultValue);
  if (!sample.ok) return sample;
  const { first, second } = sample.value;
  if (!first || !second || !UUID.test(first) || !UUID.test(second) || first === second) {
    return failure(invalidInput({ code: "invalid_id_default", table, message }));
  }
  return success(undefined);
}

export interface Entity<T extends Row = Row> {
  type: EntityType;
  props: T;
}

type IncomingForeignKey = { source: EntityType; foreignKey: ForeignKey };
type EmbeddedType = {
  field: string;
  type: EntityType;
  foreignKey: ForeignKey;
  parentLinkEntries(parent: Row): [string, Value][];
};

export class EntitySchema {
  readonly #metadata: LoadedEntityTypeMetadata[];
  readonly #embeddedEntityTypes: Set<string>;
  readonly #entityTypes = new WeakMap<LoadedEntityTypeMetadata, EntityType>();
  #incomingForeignKeysByTable?: Map<string, IncomingForeignKey[]>;

  constructor(metadata: LoadedEntityTypeMetadata[]) {
    this.#metadata = metadata;
    this.#embeddedEntityTypes = new Set(metadata.flatMap((entityType) => {
      if (!entityType.embeddings) return [];
      return entityType.embeddings.map(type => type.entityTypeName);
    }));
  }

  getEntityType(name: string): EntityType | null {
    const metadata = this.#metadata.find(entity => entity.name === name)
      ?? this.#metadata.find(entity => entity.table === name);
    return metadata ? this.#getOrCreateType(metadata) : null;
  }

  #getOrCreateType(metadata: LoadedEntityTypeMetadata): EntityType {
    let entityType = this.#entityTypes.get(metadata);
    if (!entityType) {
      entityType = new EntityType(metadata, this);
      this.#entityTypes.set(metadata, entityType);
    }
    return entityType;
  }

  getEntityTypeOrThrow(name: string): EntityType {
    const entityType = this.getEntityType(name);
    if (!entityType) throw new Error("Unknown entity.");
    return entityType;
  }

  incomingForeignKeysFor(table: string): readonly IncomingForeignKey[] {
    this.#incomingForeignKeysByTable ??= this.#indexIncomingForeignKeys();
    return this.#incomingForeignKeysByTable.get(table) ?? [];
  }

  #indexIncomingForeignKeys() {
    const byTable = new Map<string, IncomingForeignKey[]>();
    for (const metadata of this.#metadata) {
      if (!metadata.foreignKeys.length) continue;
      const source = this.#getOrCreateType(metadata);
      for (const foreignKey of metadata.foreignKeys) {
        const incoming = { source, foreignKey };
        const keys = byTable.get(foreignKey.target);
        if (keys) keys.push(incoming);
        else byTable.set(foreignKey.target, [incoming]);
      }
    }
    return byTable;
  }

  isEmbeddedEntity(name: string): boolean {
    return this.#embeddedEntityTypes.has(name);
  }

  toJSON() {
    const entities = this.#metadata.map(entity => ({
      ...entity,
      columns: entity.columns.map(({ name, type, notNull, primaryKey, defaultValue }) =>
        ({ name, type, notNull, primaryKey, defaultValue })),
    }));
    return {
      entities,
      rootEntityTypes: entities.filter(type => !this.isEmbeddedEntity(type.name)),
    };
  }

  listEntityTypeMetadata(): readonly Readonly<LoadedEntityTypeMetadata>[] {
    return this.#metadata;
  }
}

class EntityType {
  readonly metadata: Readonly<LoadedEntityTypeMetadata>;
  readonly name: string;
  readonly #schema: EntitySchema;
  readonly #fieldPaths = new Map<boolean, string[]>();
  readonly #updateSchemas = new Map<boolean, z.ZodObject>();
  #relations?: Map<string, IncomingForeignKey>;
  #validationSchema?: z.ZodObject;

  constructor(metadata: LoadedEntityTypeMetadata, schema: EntitySchema) {
    this.metadata = metadata;
    this.name = metadata.name;
    this.#schema = schema;
  }

  * getEmbeddedTypes(): Generator<EmbeddedType> {
    for (const { field, entityTypeName, foreignKeys } of this.metadata.embeddings ?? []) {
      const type = this.#schema.getEntityTypeOrThrow(entityTypeName);
      const foreignKey = type.metadata.foreignKeys.find(key =>
        key.id === foreignKeys[0] && key.target === this.metadata.table);
      if (!foreignKey) throw new Error(`Invalid embedding for field ${field} on ${this.name}.`);
      yield {
        field,
        type,
        foreignKey,
        parentLinkEntries(parent) {
          return foreignKey.columns.map((column, i) =>
            [column, parent[foreignKey.targetColumns[i]]]);
        },
      };
    }
  }

  findEmbeddedType(field: string, foreignKeyId: number): EmbeddedType | undefined {
    for (const embedded of this.getEmbeddedTypes()) {
      if (embedded.field === field && embedded.foreignKey.id === foreignKeyId) return embedded;
    }
    return undefined;
  }

  resolveRelation(name: string): IncomingForeignKey | undefined {
    this.#relations ??= this.#indexRelations();
    return this.#relations.get(name);
  }

  #indexRelations() {
    const { table } = this.metadata;
    const prefix = `${table.replace(/s$/, "")}_`;
    const relations = new Map<string, IncomingForeignKey>();
    for (const incoming of this.#schema.incomingForeignKeysFor(table)) {
      const childTable = incoming.source.metadata.table;
      relations.set(childTable, incoming);
      if (childTable.startsWith(prefix) && childTable.length > prefix.length) {
        relations.set(childTable.slice(prefix.length), incoming);
      }
    }
    for (const { field, type, foreignKey } of this.getEmbeddedTypes()) {
      relations.set(field, { source: type, foreignKey });
    }
    return relations;
  }

  fieldPaths(includeEmbeddedRootField = false): string[] {
    let fields = this.#fieldPaths.get(includeEmbeddedRootField);
    if (!fields) {
      fields = this.#collectFieldPaths(includeEmbeddedRootField, []);
      this.#fieldPaths.set(includeEmbeddedRootField, fields);
    }
    return fields;
  }

  #collectFieldPaths(includeEmbeddedRootField: boolean, ancestors: string[]): string[] {
    const entityType = this.metadata;
    const path = [...ancestors, entityType.table];
    const fields = entityType.columns.map(column => column.name);
    for (const { field, type: child } of this.getEmbeddedTypes()) {
      if (path.includes(child.metadata.table)) continue;

      if (includeEmbeddedRootField) fields.push(field);
      for (const nestedField of child.#collectFieldPaths(includeEmbeddedRootField, path)) {
        fields.push(`${field}.${nestedField}`);
      }
    }
    return fields;
  }

  getValidationSchema(): z.ZodObject {
    if (this.#validationSchema) return this.#validationSchema;

    const fields = Object.fromEntries(this.metadata.columns.map((column) => {
      const schema = columnSchema(column.type);
      return [column.name, (column.notNull ? schema : schema.nullable()).optional()];
    }));
    this.#validationSchema = z.strictObject(fields);
    return this.#validationSchema;
  }

  validateSaveInstruction(instruction: EmbeddedEntitySaveInstruction) {
    if (instruction.action !== "create") {
      const key = this.validateRecordKey(instruction.key);
      if (!key.ok) return key;
    }
    if (instruction.action === "delete") return success(undefined);

    const result = this.getValidationSchema().safeParse(instruction.data ?? {});
    if (!result.success) {
      const issues = result.error.issues;
      return failure(invalidInput({
        code: "entity_data_invalid",
        entity: this.name,
        issues,
        message: `${this.name}: ${issues.map(issue => issue.message).join(", ")}`,
      }));
    }
    return success(undefined);
  }

  getUpdateSchema(embedded: boolean): z.ZodObject {
    let schema = this.#updateSchemas.get(embedded);
    if (schema) return schema;

    const immutable = this.#immutableFields(embedded);
    for (const binding of this.metadata.bindings ?? []) immutable.add(binding.column);
    const { shape } = this.getValidationSchema();
    schema = z.object(Object.fromEntries(
      Object.entries(shape).filter(([field]) => !immutable.has(field)),
    ));
    this.#updateSchemas.set(embedded, schema);
    return schema;
  }

  pickEntityFields(data: Row) {
    const { shape } = this.getValidationSchema();
    return Object.keys(data).filter(field => Object.hasOwn(shape, field));
  }

  withBoundValues(data: Row, user?: Identity) {
    const entityType = this.metadata;
    if (!entityType.bindings?.length) return success(data);
    if (!user) return failure(invalidInput({
      code: "binding_actor_required",
      entity: entityType.name,
      message: `${entityType.name}: Field bindings require an acting user.`,
    }));
    const values = Object.create(null);
    for (const binding of entityType.bindings) {
      values[binding.column] = user[binding.userField];
    }
    const unchanged = this.validateUnchangedBindings(values, data);
    if (!unchanged.ok) return unchanged;
    return success({ ...data, ...values });
  }

  hasRecordKey(key: Row) {
    return this.metadata.key.every(field => key[field] != null);
  }

  validateRecordKey(key: Row) {
    const emptyKeyFields = this.metadata.key.filter(field => key[field] == null);
    return emptyKeyFields.length
      ? failure(invalidInput({ code: "incomplete_entity_key", fields: emptyKeyFields, message: "Missing record key." }))
      : success(undefined);
  }

  validateUnchangedBindings(expected: Row, data: Row) {
    for (const { column } of this.metadata.bindings ?? []) {
      if (column in data && expected[column] !== data[column]) {
        return failure(invalidInput({
          code: "bound_field_changed",
          entity: this.name,
          column,
          message: `${this.name}: Bound field "${column}" cannot be changed.`,
        }));
      }
    }
    return success(undefined);
  }

  validateUnchangedKeys(current: Row, data: Row, embedded: boolean) {
    for (const field of this.#immutableFields(embedded)) {
      if (field in data && !sameKeyValue(data[field], current[field])) {
        return failure(invalidInput({
          code: "immutable_key_changed",
          entity: this.name,
          field,
          message: `${this.name}: ${embedded ? "Embedded primary and foreign keys" : "Primary keys"} cannot be changed.`,
        }));
      }
    }
    return success(undefined);
  }

  #immutableFields(embedded: boolean) {
    const immutable = new Set(this.metadata.key);
    if (embedded) {
      for (const fk of this.metadata.foreignKeys) {
        for (const column of fk.columns) immutable.add(column);
      }
    }
    return immutable;
  }
}

function sameKeyValue(left: unknown, right: unknown) {
  if (left === right) return true;
  if (left == null || right == null) return false;
  if (typeof left === "object" || typeof right === "object") {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  return String(left) === String(right);
}

function columnSchema(type: ColumnType): z.ZodType<Value> {
  if (type.kind === "array") {
    const element = columnSchema(type.element);
    return z.union([z.array(element.nullable()), z.string().regex(/^\{[\s\S]*\}$/)]);
  }
  if (type.kind === "enum") return z.enum(type.values);
  if (type.kind === "integer" && type.bits === 16) return z.int().min(-32768).max(32767);
  if (type.kind === "integer" && type.bits === 32) return z.int().min(-2147483648).max(2147483647);
  if (type.kind === "integer")
    return z.union([z.int(), z.string().regex(/^[+-]?\d+$/)]);
  if (type.kind === "decimal") {
    return z.union([z.number(), z.string().regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i)]);
  }
  if (type.kind === "float") return z.number();
  if (type.kind === "boolean") {
    return z.union([z.boolean(), z.stringbool({
      truthy: ["true", "t", "yes", "y", "on", "1"],
      falsy: ["false", "f", "no", "n", "off", "0"],
    })]);
  }
  if (type.kind === "json") {
    return z.json().refine((value) => {
      if (value === null) return false;
      if (typeof value !== "string") return true;
      try {
        JSON.parse(value);
        return true;
      }
      catch {
        return false;
      }
    }, { message: "Expected valid JSON." });
  }
  return z.string();
}
