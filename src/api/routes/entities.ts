import { z } from "zod";
import type { Api } from "../context";
import type { UseSession } from "../session";
import { body, validate } from "../validation";
import type { EmbeddedEntitySaveInstruction, EntityType, SaveEntityInstruction, Row } from "../../app/domain";
import type { EntitySchema } from "../domain/entity-schema";
import type { RowWithPermissions } from "../repositories/entity-repository";
import { recordKey } from "../../utils";

const rowSchema = z.record(z.string(), z.json());
const draftFields = {
  data: rowSchema.optional(),
  children: z.lazy(() => z.array(z.strictObject({
    field: z.string(),
    foreignKey: z.number().int(),
    operations: z.array(embeddedRecordDraft),
  }))).optional(),
};
const recordDraft: z.ZodType<SaveEntityInstruction> = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), ...draftFields }),
  z.strictObject({ action: z.literal("update"), key: rowSchema, ...draftFields }),
]);
const embeddedRecordDraft: z.ZodType<EmbeddedEntitySaveInstruction> = z.union([
  recordDraft,
  z.strictObject({ action: z.literal("delete"), key: rowSchema }),
]);

const keySchema = z.string().transform((raw) => {
  try {
    return rowSchema.parse(JSON.parse(raw));
  }
  catch {
    return null;
  }
}).refine((value): value is Row => value !== null, { error: "Invalid record key." });

export function registerEntities(app: Api, useAuthorized: UseSession) {
  app.put("/entities/:entity", async (c) => {
    const draft = await body(c, recordDraft);
    return c.json(await useAuthorized(c, async ({ entities, entitySchema }) => {
      const name = c.req.param("entity");
      if (draft.action === "update") await entities.get(name, draft.key);
      const saved = await entities.save(name, draft);
      const entity = entitySchema.getEntityTypeOrThrow(name);
      const row = await entities.get(name, recordKey(entity, saved) as Row);
      return readableRecord(row, entity, entitySchema);
    }));
  });
  app.get("/entities/:entity", async (c) => {
    const filters = Object.fromEntries(Object.entries(c.req.queries())
      .filter(([name]) => name.startsWith("filters."))
      .map(([name, values]) => [name.slice("filters.".length), values.flatMap(value => value.split(","))]));
    return c.json(await useAuthorized(c, async ({ entities, entitySchema }) => {
      const name = c.req.param("entity");
      const rows = await entities.list(name, filters);
      const entity = entitySchema.getEntityTypeOrThrow(name);
      return rows.map(row => readableRecord(row, entity, entitySchema));
    }));
  });
  app.get("/entities/:entity/:key", async c =>
    c.json(await useAuthorized(c, async ({ entities, entitySchema }) => {
      const name = c.req.param("entity");
      const row = await entities.get(name, validate(keySchema, c.req.param("key")));
      return readableRecord(row, entitySchema.getEntityTypeOrThrow(name), entitySchema);
    })));
  app.delete("/entities/:entity/:key", async (c) => {
    await useAuthorized(c, ({ entities }) => entities.delete(
      c.req.param("entity"),
      validate(keySchema, c.req.param("key")),
      c.get("identity"),
    ));
    return c.body(null, 204);
  });
}

function readableRecord(row: RowWithPermissions, entityType: EntityType, schema: EntitySchema) {
  const permissions = row.$permissions;
  const read = permissions?.read;
  const canReadField = (field: string) => !!read?.allowed && (Object.hasOwn(read.fields, field)
    ? read.fields[field]
    : read.defaultFieldAllowed);
  const paths = schema.getFieldPaths(entityType).filter(canReadField);

  function project(record: Row, type: EntityType, prefix = ""): Row {
    const fields = schema.pickEntityFields(type, record)
      .filter(field => canReadField(`${prefix}${field}`))
      .map(field => [field, record[field]]);
    const result: Row = Object.fromEntries(fields);
    if (!type.embeddings) return result;

    for (const embedding of type.embeddings) {
      const nestedPrefix = `${prefix}${embedding.field}.`;
      const value = record[embedding.field];
      if (typeof value !== "object" || !paths.some(path => path.startsWith(nestedPrefix))) continue;
      const childType = schema.getEntityTypeOrThrow(embedding.entityTypeName);
      result[embedding.field] = Array.isArray(value)
        ? (value as Row[]).map(child => project(child, childType, nestedPrefix))
        : value && project(value, childType, nestedPrefix);
    }
    return result;
  }

  const entityResponse: RowWithPermissions = project(row, entityType);
  entityResponse.$permissions = permissions;

  return entityResponse;
}
