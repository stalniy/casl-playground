import { z } from "zod";
import type { Api } from "../context";
import type { UseSession } from "../session";
import { body, validate } from "../validation";
import type { RecordDraft, Row } from "../../app/domain";

const rowSchema = z.record(z.string(), z.json());
const recordDraft: z.ZodType<RecordDraft> = z.lazy(() => z.strictObject({
  action: z.enum(["create", "update", "delete"]),
  key: rowSchema.optional(),
  data: rowSchema.optional(),
  children: z.array(z.strictObject({
    field: z.string(),
    foreignKey: z.number().int(),
    operations: z.array(recordDraft),
  })).optional(),
}));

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
  app.get("/entities/:entity", async c =>
    c.json(await useAuthorized(c, ({ entities }) => entities.list(c.req.param("entity")))));
  app.get("/entities/:entity/:key", async c =>
    c.json(await useAuthorized(c, ({ entities }) => entities.get(c.req.param("entity"), validate(keySchema, c.req.param("key"))))));
  app.delete("/entities/:entity/:key", async c =>
    c.json(await useAuthorized(c, ({ entities }) => entities.delete(c.req.param("entity"), validate(keySchema, c.req.param("key"))))));
}
