import { z } from "zod";
import type { Api } from "../context";
import type { UseSession } from "../session";
import { body } from "../validation";
import { success } from "../services/result";
import { introspect } from "../db/model";

const record = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
const key = (raw: string) => {
  try {
    return record.parse(JSON.parse(raw));
  }
  catch {
    throw new Error("Invalid record key.");
  }
};

export function registerEntities(app: Api, use: UseSession) {
  app.get("/model", async c =>
    c.json(
      await use(c, ({ db }) =>
        success({
          entities: introspect(db).entities,
          sql: db.exec("SELECT sql FROM playground_model WHERE id = 1")[0]?.values[0]?.[0],
          seeds: db.exec("SELECT seeds FROM playground_model WHERE id = 1")[0]?.values[0]?.[0],
        })),
    ));
  app.get("/entities/:entity", async c =>
    c.json(await use(c, ({ entities }) => entities.list(c.req.param("entity")))));
  app.get("/entities/:entity/:key", async c =>
    c.json(
      await use(c, ({ entities }) => entities.get(c.req.param("entity"), key(c.req.param("key")))),
    ));
  app.post("/entities/:entity", async (c) => {
    const data = await body(c, record);
    return c.json(
      await use(c, ({ entities }) => entities.create(c.req.param("entity"), data)),
      201,
    );
  });
  app.patch("/entities/:entity/:key", async (c) => {
    const data = await body(c, record);
    return c.json(
      await use(c, ({ entities }) =>
        entities.update(c.req.param("entity"), key(c.req.param("key")), data)),
    );
  });
  app.delete("/entities/:entity/:key", async c =>
    c.json(
      await use(c, ({ entities }) =>
        entities.delete(c.req.param("entity"), key(c.req.param("key")))),
    ));
  app.patch("/entities/:entity/:key/relations/:child/:fk", async (c) => {
    const selected = await body(c, z.strictObject({ selected: z.array(record) }));
    return c.json(
      await use(c, ({ entities }) =>
        entities.assign(
          c.req.param("entity"),
          key(c.req.param("key")),
          c.req.param("child"),
          Number(c.req.param("fk")),
          selected.selected,
        )),
    );
  });
}
