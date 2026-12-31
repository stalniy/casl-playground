import { z } from "zod";
import type { UseSession } from "../bindSession.ts";
import type { Api } from "../context.ts";
import { body } from "../validation.ts";
import { errorResponse, respondWithResult } from "../responseUtils.ts";
import { success } from "../../domain/result.ts";
import { DEFAULT_SCHEMA_SQL } from "../../infra/seeds/defaultEntitySchema.ts";
import { defaultSeeds } from "../../infra/seeds/defaultSeeds.ts";
import { hasDropKeyword } from "../../infra/db/hasDropKeyword.ts";

const applySchemaInput = z.strictObject({
  sql: z.string().min(1).max(100_000).refine(sql => !hasDropKeyword(sql), {
    message: "DROP is not allowed in schema SQL. The playground removes the old schema automatically.",
  }),
  seeds: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});
export function registerApplySchema(app: Api, use: UseSession) {
  for (const [path, method, save] of [
    ["/entity-schema/validate", "post", false],
    ["/entity-schema", "put", true],
  ] as const) {
    app[method](path, respondWithResult(async (c) => {
      const draft = await body(c, applySchemaInput);
      if (!draft.ok) return draft;
      const { sql, seeds } = draft.value;
      if (save) {
        return use(c, ({ entitySchemaService }) => entitySchemaService.applySchema(sql, seeds));
      }
      const result = await use(c, async ({ entitySchemaService }) =>
        success(await entitySchemaService.validateSchema(sql, seeds)));
      return result.ok ? result.value : result;
    }));
  }
}

const generateSeedsSchemaInput = applySchemaInput.pick({ sql: true });
export function registerGenerateSeeds(app: Api, use: UseSession) {
  app.post("/entity-schema/generate-seeds", respondWithResult(async (c) => {
    const input = await body(c, generateSeedsSchemaInput);
    if (!input.ok) return input;
    const result = await use(c, async ({ entitySchemaService }) =>
      success(await entitySchemaService.generateSeeds(input.value.sql)));
    return result.ok ? result.value : result;
  }));
}

export function registerGetSchema(app: Api, use: UseSession) {
  app.get("/entity-schema", respondWithResult(c => use(c, async ({ entitySchemaService }) =>
    entitySchemaService.get())));
}

export function registerResetEverything(app: Api, use: UseSession) {
  app.post("/reset-all", async (c) => {
    const result = await use(c, ({ entitySchemaService }) => {
      return entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false);
    });
    return result.ok ? c.body(null, 204) : errorResponse(c, result.error);
  });
}
