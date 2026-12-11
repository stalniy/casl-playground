import { z } from "zod";
import { HTTPException } from "hono/http-exception";
import type { Api } from "../context";
import type { UseSession } from "../session";
import { body } from "../validation";

const keySchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));

const entityBody = z.record(
  z.string(),
  z.union([
    z.string(),
    z.number(),
    z.null(),
  ]),
);
const recordDraft: z.ZodType<import("../services/embedded-save").RecordDraft> = z.lazy(() => z.strictObject({
  action: z.enum(["create", "update", "delete"]),
  key: keySchema.optional(),
  data: entityBody.optional(),
  children: z.array(z.strictObject({
    field: z.string(),
    foreignKey: z.number().int(),
    operations: z.array(recordDraft),
  })).optional(),
}));
const key = (raw: string) => {
  try {
    return keySchema.parse(JSON.parse(raw));
  }
  catch {
    throw new HTTPException(400, { message: "Invalid record key." });
  }
};

export function registerEntities(app: Api, use: UseSession) {
  app.post("/entities/:entity/save", async (c) => {
    const draft = await body(c, recordDraft);
    return c.json(await use(c, ({ entities }) => entities.saveEmbedded(c.req.param("entity"), draft)));
  });
  app.get("/entities/:entity", async c =>
    c.json(await use(c, ({ entities }) => entities.list(c.req.param("entity")))));
  app.get("/entities/:entity/:key", async c =>
    c.json(await use(c, ({ entities }) => entities.get(c.req.param("entity"), key(c.req.param("key"))))));
  app.post("/entities/:entity", async (c) => {
    const data = await body(c, entityBody);
    return c.json(await use(c, ({ entities }) => entities.create(c.req.param("entity"), data)), 201);
  });
  app.patch("/entities/:entity/:key", async (c) => {
    const data = await body(c, entityBody);
    return c.json(await use(c, ({ entities }) =>
      entities.update(c.req.param("entity"), key(c.req.param("key")), data)));
  });
  app.delete("/entities/:entity/:key", async c =>
    c.json(await use(c, ({ entities }) => entities.delete(c.req.param("entity"), key(c.req.param("key"))))));
  app.patch("/entities/:entity/:key/relations/:child/:fk", async (c) => {
    const { selected } = await body(c, z.strictObject({ selected: z.array(keySchema) }));
    return c.json(await use(c, ({ entities }) => entities.assign(
      c.req.param("entity"),
      key(c.req.param("key")),
      c.req.param("child"),
      Number(c.req.param("fk")),
      selected,
    )));
  });
}
