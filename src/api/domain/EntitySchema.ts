import type { ColumnDetails, ColumnType } from "./ColumnType";
import { failure, success, type DomainError, type Result } from "./result";
import { z } from "zod";
import type {
  Column,
  EmbeddedEntitySaveInstruction,
  EntityTypeMetadata,
  ForeignKey,
  Identity,
  Row,
  Value,
} from "../../app/domain";

export type { EntityType };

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
  readonly #metadata: EntityTypeMetadata[];
  readonly #embeddedEntityTypes: Set<string>;
  readonly #entityTypes = new WeakMap<EntityTypeMetadata, EntityType>();
  #incomingForeignKeysByTable?: Map<string, IncomingForeignKey[]>;

  readonly #columnDetailsByColumn: ReadonlyMap<Column, ColumnDetails>;

  constructor(
    metadata: EntityTypeMetadata[],
    columnDetailsByColumn: ReadonlyMap<Column, ColumnDetails> = new Map(),
  ) {
    this.#metadata = metadata;
    this.#columnDetailsByColumn = columnDetailsByColumn;
    this.#embeddedEntityTypes = new Set(metadata.flatMap((entityType) => {
      if (!entityType.embeddings) return [];
      return entityType.embeddings.map(type => type.entityTypeName);
    }));
  }

  columnDetails(column: Column): ColumnDetails {
    const details = this.#columnDetailsByColumn.get(column);
    if (!details) throw new Error(`Missing type information for column "${column.name}".`);
    return details;
  }

  getEntityType(name: string): EntityType | null {
    const metadata = this.#metadata.find(entity => entity.name === name)
      ?? this.#metadata.find(entity => entity.table === name);
    return metadata ? this.#getOrCreateType(metadata) : null;
  }

  #getOrCreateType(metadata: EntityTypeMetadata): EntityType {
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
    return {
      entities: this.#metadata,
      rootEntityTypes: this.#metadata.filter(type => !this.isEmbeddedEntity(type.name)),
    };
  }

  listEntityTypeMetadata(): readonly Readonly<EntityTypeMetadata>[] {
    return this.#metadata;
  }
}

class EntityType {
  readonly metadata: Readonly<EntityTypeMetadata>;
  readonly name: string;
  readonly #schema: EntitySchema;
  readonly #fieldPaths = new Map<boolean, string[]>();
  readonly #updateSchemas = new Map<boolean, z.ZodObject>();
  #validationSchema?: z.ZodObject;

  constructor(metadata: EntityTypeMetadata, schema: EntitySchema) {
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

  incomingForeignKeys() {
    return this.#schema.incomingForeignKeysFor(this.metadata.table);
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
      const schema = columnSchema(this.#schema.columnDetails(column).type);
      return [column.name, (column.notNull ? schema : schema.nullable()).optional()];
    }));
    this.#validationSchema = z.strictObject(fields);
    return this.#validationSchema;
  }

  validateRecordInstruction(draft: EmbeddedEntitySaveInstruction): Result<void, DomainError> {
    if (draft.action !== "create" && !hasRecordKey(this.metadata, draft.key)) {
      return failure("invalid", "Missing record key.");
    }
    if (draft.action === "delete") return success(undefined);
    const result = this.getValidationSchema().safeParse(draft.data ?? {});
    if (!result.success) {
      return failure("invalid", `${this.name}: ${result.error.issues.map(issue => issue.message).join(", ")}`);
    }
    return success(undefined);
  }

  getUpdateSchema(embedded: boolean): z.ZodObject {
    let schema = this.#updateSchemas.get(embedded);
    if (schema) return schema;

    const immutable = immutableFields(this.metadata, embedded);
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

  withBoundValues(data: Row, user?: Identity): Result<Row, DomainError> {
    const entityType = this.metadata;
    if (!entityType.bindings?.length) return success(data);
    if (!user) return failure("invalid", `${entityType.name}: Field bindings require an acting user.`);
    const values = Object.create(null);
    for (const binding of entityType.bindings) {
      values[binding.column] = user[binding.userField];
    }
    const unchanged = validateUnchangedBindings(entityType, values, data);
    if (!unchanged.ok) return unchanged;
    return success({ ...data, ...values });
  }
}

export function hasRecordKey(entityType: EntityTypeMetadata, key: Row) {
  return entityType.key.every(field => key[field] != null);
}

export function validateUnchangedBindings(
  entityType: EntityTypeMetadata,
  expected: Row,
  data: Row,
) {
  for (const { column } of entityType.bindings ?? []) {
    if (column in data && expected[column] !== data[column]) {
      return failure("invalid", `${entityType.name}: Bound field "${column}" cannot be changed.`);
    }
  }
  return success(undefined);
}

export function validateUnchangedKeys(
  entityType: EntityTypeMetadata,
  current: Row,
  data: Row,
  embedded: boolean,
) {
  for (const field of immutableFields(entityType, embedded)) {
    if (field in data && !sameKeyValue(data[field], current[field])) {
      return failure("invalid", `${entityType.name}: ${embedded ? "Embedded primary and foreign keys" : "Primary keys"} cannot be changed.`);
    }
  }
  return success(undefined);
}

function immutableFields(entityType: EntityTypeMetadata, embedded: boolean) {
  const immutable = new Set(entityType.key);
  if (embedded) {
    for (const fk of entityType.foreignKeys) {
      for (const column of fk.columns) immutable.add(column);
    }
  }
  return immutable;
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
