import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { Column, EntityType, Identity, Row, Value } from "../../app/domain";

export class EntitySchema {
  readonly #entityTypes: EntityType[];
  readonly #embeddedEntityTypes: Set<string>;

  constructor(entityTypes: EntityType[]) {
    this.#entityTypes = entityTypes;
    this.#embeddedEntityTypes = new Set(entityTypes.flatMap((entityType) => {
      if (!entityType.embeddings) return [];
      return entityType.embeddings.map(type => type.entityTypeName);
    }));
  }

  getEntityType(name: string): EntityType | null {
    const entityType = this.#entityTypes.find(entity => entity.name === name)
      ?? this.#entityTypes.find(entity => entity.table === name);
    return entityType || null;
  }

  getEntityTypeOrThrow(name: string): EntityType {
    const entityType = this.getEntityType(name);
    if (!entityType) throw new HTTPException(400, { message: "Unknown entity." });
    return entityType;
  }

  getRecordSchema(name: string) {
    const entity = this.getEntityTypeOrThrow(name);
    const fields = Object.fromEntries(entity.columns.map((column) => {
      const schema = columnSchema(column);
      return [column.name, (column.notNull ? schema : schema.nullable()).optional()];
    }));
    return z.strictObject(fields);
  }

  getFieldPaths(entityType: EntityType, ancestors: string[] = []): string[] {
    const path = [...ancestors, entityType.table];
    const fields = entityType.columns.map(column => column.name);
    for (const embedding of entityType.embeddings ?? []) {
      const child = this.getEntityTypeOrThrow(embedding.entityTypeName);
      if (path.includes(child.table)) continue;
      fields.push(...this.getFieldPaths(child, path).map(field => `${embedding.field}.${field}`));
    }
    return fields;
  }

  isEmbeddedEntity(name: string): boolean {
    return this.#embeddedEntityTypes.has(name);
  }

  rootEntityTypes(): EntityType[] {
    return this.#entityTypes.filter(type => !this.isEmbeddedEntity(type.name));
  }

  get entities(): EntityType[] {
    return [...this.#entityTypes];
  }

  toJSON() {
    return {
      entities: this.#entityTypes,
      rootEntityTypes: this.rootEntityTypes(),
    };
  }

  getEntityTypes(): readonly Readonly<EntityType>[] {
    return this.#entityTypes;
  }
}

export function entityFields(entityType: EntityType, data: Row) {
  const knownColumns = new Set(entityType.columns.map(column => column.name));
  return Object.keys(data).filter(field => knownColumns.has(field));
}

function immutableFields(entityType: EntityType, embedded: boolean) {
  const immutable = new Set(entityType.key);
  if (embedded) {
    for (const fk of entityType.foreignKeys) {
      for (const column of fk.columns) immutable.add(column);
    }
  }
  return immutable;
}

export function assertUnchangedKeys(
  entityType: EntityType,
  current: Row,
  data: Row,
  embedded: boolean,
) {
  for (const field of immutableFields(entityType, embedded)) {
    if (field in data && !sameKeyValue(data[field], current[field])) {
      throw new Error(`${entityType.name}: ${embedded ? "Embedded primary and foreign keys" : "Primary keys"} cannot be changed.`);
    }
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

export function updateValues(entityType: EntityType, current: Row, data: Row, embedded: boolean) {
  assertUnchangedKeys(entityType, current, data, embedded);
  assertUnchangedBindings(entityType, current, data);
  const immutable = immutableFields(entityType, embedded);
  for (const binding of entityType.bindings ?? []) immutable.add(binding.column);
  return Object.fromEntries(entityFields(entityType, data)
    .filter(field => !immutable.has(field))
    .map(field => [field, data[field]]));
}

export function assertUnchangedBindings(entityType: EntityType, expected: Row, data: Row) {
  for (const { column } of entityType.bindings ?? []) {
    if (column in data && expected[column] !== data[column]) {
      throw new Error(`${entityType.name}: Bound field "${column}" cannot be changed.`);
    }
  }
}

export function boundCreateValues(entityType: EntityType, data: Row, user?: Identity): Row {
  const bindings = entityType.bindings ?? [];
  if (!bindings.length) return data;
  if (!user) throw new Error(`${entityType.name}: Field bindings require an acting user.`);
  const values = Object.fromEntries(
    bindings.map(({ column, userField }) => [column, user[userField]]),
  );
  assertUnchangedBindings(entityType, values, data);
  return { ...data, ...values };
}

function columnSchema(column: Column): z.ZodType<Value> {
  const type = column.type.toLowerCase();
  if (type.endsWith("[]")) {
    const element = columnSchema({ ...column, type: type.slice(0, -2) });
    return z.union([z.array(element.nullable()), z.string().regex(/^\{[\s\S]*\}$/)]);
  }
  if (column.enumValues) return z.enum(column.enumValues);
  if (/^(smallint|int2|smallserial)$/.test(type)) return z.int().min(-32768).max(32767);
  if (/^(integer|int|int4|serial)$/.test(type)) return z.int().min(-2147483648).max(2147483647);
  if (/^(bigint|int8|bigserial)$/.test(type))
    return z.union([z.int(), z.string().regex(/^[+-]?\d+$/)]);
  if (/^(numeric|decimal)(?:\(|$)/.test(type)) {
    return z.union([z.number(), z.string().regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i)]);
  }
  if (/^(real|double precision|float[48]?)$/.test(type)) return z.number();
  if (/^bool(?:ean)?$/.test(type)) {
    return z.union([z.boolean(), z.stringbool({
      truthy: ["true", "t", "yes", "y", "on", "1"],
      falsy: ["false", "f", "no", "n", "off", "0"],
    })]);
  }
  if (/^jsonb?$/.test(type)) {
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
