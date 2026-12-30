import { z } from "zod";
import type { Api, ApiContext } from "../context";
import type { UseAuthorizedSession } from "../bindSession";
import { body, validate } from "../validation";
import { success } from "../../domain/result";
import { errorResponse, respondWithResult } from "../responseUtils";
import type { EmbeddedEntitySaveInstruction, SaveEntityInstruction, Row } from "../../../app/domain";
import type { Entity, EntityType } from "../../domain/EntitySchema";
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
  app.get("/entities/:entity", respondWithResult((c: ApiContext<"/entities/:entity">) => {
    const filters = Object.fromEntries(Object.entries(c.req.queries())
      .filter(([name]) => name.startsWith("filters."))
      .map(([name, values]) => [name.slice("filters.".length), values.flatMap(value => value.split(","))]));

    return useAuthorized(c, async ({ entitiesService, entityAuthz }) => {
      const name = c.req.param("entity");
      const result = await entitiesService.list(name, entityAuthz, filters);
      if (!result.ok) return result;
      return success(result.value.map(readableRecord));
    });
  }));

  app.get("/entities/:entity/:key", respondWithResult((c: ApiContext<"/entities/:entity/:key">) =>
    useAuthorized(c, async ({ entitiesService, entityAuthz }) => {
      const name = c.req.param("entity");
      const key = validate(keySchema, c.req.param("key"));
      if (!key.ok) return key;
      const result = await entitiesService.get(name, key.value, entityAuthz);
      if (!result.ok) return result;
      return success(readableRecord(result.value));
    })));

  app.put("/entities/:entity", respondWithResult(async (c: ApiContext<"/entities/:entity">) => {
    const inputValidation = await body(c, recordDraft);
    if (!inputValidation.ok) return inputValidation;
    const input = inputValidation.value;

    return useAuthorized(c, async ({ entitiesService, entityAuthz }) => {
      const name = c.req.param("entity");
      if (input.action === "update") {
        const current = await entitiesService.get(name, input.key, entityAuthz);
        if (!current.ok) return current;
      }
      const savedResult = await entitiesService.save(name, input, entityAuthz);
      if (!savedResult.ok) return savedResult;

      const key = recordKey(savedResult.value.type.metadata, savedResult.value.props) as Row;
      const readBack = await entitiesService.get(name, key, entityAuthz);
      if (!readBack.ok) return readBack;
      return success(readableRecord(readBack.value));
    });
  }));

  app.delete("/entities/:entity/:key", async (c) => {
    const result = await useAuthorized(c, async ({ entitiesService, entityAuthz }) => {
      const key = validate(keySchema, c.req.param("key"));
      if (!key.ok) return key;
      return entitiesService.delete(c.req.param("entity"), key.value, entityAuthz);
    });
    return result.ok ? c.body(null, 204) : errorResponse(c, result.error);
  });
}

function readableRecord({ type: entityType, props }: Entity<RowWithPermissions>) {
  const permissions = props.$permissions;
  const read = permissions?.read;
  const canReadField = (field: string) => !!read?.allowed && (Object.hasOwn(read.fields, field)
    ? read.fields[field]
    : read.defaultFieldAllowed);
  const paths = entityType.fieldPaths().filter(canReadField);

  function project(record: Row, entityType: EntityType, prefix = ""): Row {
    const fields = entityType.pickEntityFields(record)
      .filter(field => canReadField(`${prefix}${field}`))
      .map(field => [field, record[field]]);
    const result: Row = Object.fromEntries(fields);
    for (const embedding of entityType.metadata.embeddings ?? []) {
      const nestedPrefix = `${prefix}${embedding.field}.`;
      const value = record[embedding.field];
      if (typeof value !== "object" || !paths.some(path => path.startsWith(nestedPrefix))) continue;
      const childType = entityType.resolveEmbeddedType(embedding);
      result[embedding.field] = Array.isArray(value)
        ? (value as Row[]).map(child => project(child, childType, nestedPrefix))
        : value && project(value, childType, nestedPrefix);
    }
    return result;
  }

  const entityResponse: RowWithPermissions = project(props, entityType);
  entityResponse.$permissions = permissions;

  return entityResponse;
}
