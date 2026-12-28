import { z } from "zod";
import type { Api, ApiContext } from "../context";
import type { UseAuthorizedSession } from "../session";
import { body, validate } from "../validation";
import { success } from "../../domain/result";
import { errorResponse } from "../error-response";
import { respondWithResult } from "../respond-with-result";
import type { EmbeddedEntitySaveInstruction, EntityType, SaveEntityInstruction, Row } from "../../../app/domain";
import type { EntitySchema } from "../../domain/EntitySchema";
import type { RowWithPermissions } from "../../infra/repositories/EntityRepository";
import { recordKey } from "../../../utils";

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

export function registerEntities(app: Api, useAuthorized: UseAuthorizedSession) {
  app.put("/entities/:entity", respondWithResult(async (c: ApiContext<"/entities/:entity">) => {
    const input = await body(c, recordDraft);
    if (!input.ok) return input;
    const draft = input.value;
    return useAuthorized(c, async ({ loadEntities }) => {
      const { entities, entitySchema } = await loadEntities();
      const name = c.req.param("entity");
      if (draft.action === "update") {
        const current = await entities.get(name, draft.key);
        if (!current.ok) return current;
      }
      const saved = await entities.save(name, draft);
      if (!saved.ok) return saved;
      const entity = entitySchema.getEntityTypeOrThrow(name);
      const row = await entities.get(name, recordKey(entity, saved.value) as Row);
      if (!row.ok) return row;
      return success(readableRecord(row.value, entity, entitySchema));
    });
  }));
  app.get("/entities/:entity", respondWithResult((c: ApiContext<"/entities/:entity">) => {
    const filters = Object.fromEntries(Object.entries(c.req.queries())
      .filter(([name]) => name.startsWith("filters."))
      .map(([name, values]) => [name.slice("filters.".length), values.flatMap(value => value.split(","))]));
    return useAuthorized(c, async ({ loadEntities }) => {
      const { entities, entitySchema } = await loadEntities();
      const name = c.req.param("entity");
      const rows = await entities.list(name, filters);
      if (!rows.ok) return rows;
      const entity = entitySchema.getEntityTypeOrThrow(name);
      return success(rows.value.map(row => readableRecord(row, entity, entitySchema)));
    });
  }));
  app.get("/entities/:entity/:key", respondWithResult((c: ApiContext<"/entities/:entity/:key">) =>
    useAuthorized(c, async ({ loadEntities }) => {
      const name = c.req.param("entity");
      const key = validate(keySchema, c.req.param("key"));
      if (!key.ok) return key;
      const { entities, entitySchema } = await loadEntities();
      const row = await entities.get(name, key.value);
      if (!row.ok) return row;
      return success(readableRecord(
        row.value,
        entitySchema.getEntityTypeOrThrow(name),
        entitySchema,
      ));
    })));
  app.delete("/entities/:entity/:key", async (c) => {
    const result = await useAuthorized(c, async ({ loadEntities }) => {
      const key = validate(keySchema, c.req.param("key"));
      if (!key.ok) return key;
      const { entities } = await loadEntities();
      return entities.delete(c.req.param("entity"), key.value, c.get("identity"));
    });
    return result.ok ? c.body(null, 204) : errorResponse(c, result.error);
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
