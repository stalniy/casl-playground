import { z } from "zod";
import type { SessionService } from "../../app/services/sessionService";
import type { UseSession } from "../session";
import type { Api } from "../context";
import { body } from "../validation";
import { applyModelToSession, generateModelSeeds, getModel, validateDraft } from "../../app/services/entitySchemaService";
import { respondWithResult } from "../respond-with-result";
import { errorResponse } from "../error-response";
import { DEFAULT_SCHEMA_SQL } from "../../infra/seeds/defaultEntitySchema";
import { defaultSeeds } from "../../infra/seeds/defaultSeeds";

const applySchemaInput = z.strictObject({
  sql: z.string().min(1).max(100_000),
  seeds: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});
export function registerApplySchema(app: Api, sessions: SessionService) {
  for (const [path, method, save] of [
    ["/model/validate", "post", false],
    ["/model", "put", true],
  ] as const) {
    app[method](path, respondWithResult(async (c) => {
      const draft = await body(c, applySchemaInput);
      if (!draft.ok) return draft;
      const { sql, seeds } = draft.value;
      return save
        ? sessions.useResult(c.get("session"), services => applyModelToSession(services, sql, seeds))
        : validateDraft(sql, seeds);
    }));
  }
}

const generateSeedsSchemaInput = applySchemaInput.pick({ sql: true });
export function registerGenerateSeeds(app: Api) {
  app.post("/model/generate-seeds", respondWithResult(async (c) => {
    const input = await body(c, generateSeedsSchemaInput);
    if (!input.ok) return input;
    return generateModelSeeds(input.value.sql);
  }));
}

export function registerGetSchema(app: Api, use: UseSession) {
  app.get("/model", respondWithResult(c => use(c, ({ db, entitySchema }) =>
    getModel(db, entitySchema))));
}

export function registerResetEverything(app: Api, use: UseSession) {
  app.post("/reset-all", async (c) => {
    const result = await use(c, (services) => {
      return applyModelToSession(services, DEFAULT_SCHEMA_SQL, defaultSeeds, false);
    });
    return result.ok ? c.body(null, 204) : errorResponse(c, result.error);
  });
}
