import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { Column, EntityType, Value } from "../../app/domain";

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
