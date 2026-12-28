import { z } from "zod";
import type { SessionService } from "../../app/services/sessionService";
import type { UseSession } from "../session";
import type { Api } from "../context";
import { body } from "../validation";
import { applyModel, generateModelSeeds, getModel, validateDraft } from "../../app/services/entitySchemaService";
import { respondWithResult } from "../respond-with-result";

const input = z.strictObject({
  sql: z.string().min(1).max(100_000),
  seeds: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});
export function registerApplyModel(app: Api, sessions: SessionService) {
  for (const [path, method, save] of [
    ["/model/validate", "post", false],
    ["/model", "put", true],
  ] as const) {
    app[method](path, respondWithResult(async (c) => {
      const draft = await body(c, input);
      if (!draft.ok) return draft;
      const { sql, seeds } = draft.value;
      return save ? applyModel(sessions, c.get("session"), sql, seeds) : validateDraft(sql, seeds);
    }));
  }
}

export function registerGenerateSeeds(app: Api) {
  app.post("/model/generate-seeds", respondWithResult(async (c) => {
    const input = await body(c, z.strictObject({ sql: z.string().min(1).max(100_000) }));
    if (!input.ok) return input;
    return generateModelSeeds(input.value.sql);
  }));
}

export function registerGetModel(app: Api, use: UseSession) {
  app.get("/model", respondWithResult(c => use(c, ({ dbAdapter, entitySchema }) =>
    getModel(dbAdapter, entitySchema))));
}
