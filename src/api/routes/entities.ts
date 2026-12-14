import { z } from "zod";
import { HTTPException } from "hono/http-exception";
import type { Api } from "../context";
import type { UseSession } from "../session";
import { body } from "../validation";
import type { RecordDraft } from "../services/embedded-save";

const rowSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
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
const key = (raw: string) => {
  try {
    return rowSchema.parse(JSON.parse(raw));
  }
  catch {
    throw new HTTPException(400, { message: "Invalid record key." });
  }
};

export function registerEntities(app: Api, useAuthorized: UseSession) {
  app.post("/entities/:entity/save", async (c) => {
    const draft = await body(c, recordDraft);
    return c.json(await useAuthorized(c, ({ entities }) => entities.saveEmbedded(c.req.param("entity"), draft)));
  });
  app.get("/entities/:entity", async c =>
    c.json(await useAuthorized(c, ({ entities }) => entities.list(c.req.param("entity")))));
  app.get("/entities/:entity/:key", async c =>
    c.json(await useAuthorized(c, ({ entities }) => entities.get(c.req.param("entity"), key(c.req.param("key"))))));
  app.post("/entities/:entity", async (c) => {
    const data = await body(c, rowSchema);
    return c.json(await useAuthorized(c, ({ entities }) => entities.create(c.req.param("entity"), data)), 201);
  });
  app.patch("/entities/:entity/:key", async (c) => {
    const data = await body(c, rowSchema);
    return c.json(await useAuthorized(c, ({ entities }) =>
      entities.update(c.req.param("entity"), key(c.req.param("key")), data)));
  });
  app.delete("/entities/:entity/:key", async c =>
    c.json(await useAuthorized(c, ({ entities }) => entities.delete(c.req.param("entity"), key(c.req.param("key"))))));
}
