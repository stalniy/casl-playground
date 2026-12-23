import { z } from "zod";
import type { Api } from "../context";
import type { UseSession } from "../session";
import { body, validate } from "../validation";
import type { EmbeddedRecordDraft, RecordDraft, Row } from "../../app/domain";

const rowSchema = z.record(z.string(), z.json());
const draftFields = {
  data: rowSchema.optional(),
  children: z.lazy(() => z.array(z.strictObject({
    field: z.string(),
    foreignKey: z.number().int(),
    operations: z.array(embeddedRecordDraft),
  }))).optional(),
};
const recordDraft: z.ZodType<RecordDraft> = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), ...draftFields }),
  z.strictObject({ action: z.literal("update"), key: rowSchema, ...draftFields }),
]);
const embeddedRecordDraft: z.ZodType<EmbeddedRecordDraft> = z.union([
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
    return c.json(await useAuthorized(c, async ({ entities }) => {
      return await entities.save(c.req.param("entity"), draft);
    }));
  });
  app.get("/entities/:entity", async (c) => {
    const filters = Object.fromEntries(Object.entries(c.req.queries())
      .filter(([name]) => name.startsWith("filters."))
      .map(([name, values]) => [name.slice("filters.".length), values.flatMap(value => value.split(","))]));
    return c.json(await useAuthorized(c, ({ entities }) =>
      entities.list(c.req.param("entity"), filters)));
  });
  app.get("/entities/:entity/:key", async c =>
    c.json(await useAuthorized(c, ({ entities }) => entities.get(c.req.param("entity"), validate(keySchema, c.req.param("key"))))));
  app.delete("/entities/:entity/:key", async (c) => {
    await useAuthorized(c, ({ entities }) => entities.delete(
      c.req.param("entity"),
      validate(keySchema, c.req.param("key")),
      c.get("identity"),
    ));
    return c.body(null, 204);
  });
}
