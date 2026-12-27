import { z } from "zod";
import type { PostgresSessions } from "../../infrastructure/db/postgres-sessions";
import type { UseSession } from "../session";
import type { Api } from "../context";
import { readonlyDefaultSql } from "../../infrastructure/db/postgres-schema";
import { body } from "../validation";
import { generateModelSeeds } from "../../application/model";
import { success } from "../../domain/result";
import { respondWithResult } from "./respond-with-result";

const input = z.strictObject({
  sql: z.string().min(1).max(100_000),
  seeds: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});
export function registerApplyModel(app: Api, sessions: PostgresSessions) {
  for (const [path, method, save] of [
    ["/model/validate", "post", false],
    ["/model", "put", true],
  ] as const) {
    app[method](path, respondWithResult<string, object>(async (c) => {
      const draft = await body(c, input);
      if (!draft.ok) return draft;
      const { sql, seeds } = draft.value;
      const result = await sessions.apply(c.get("session"), sql, seeds, save);
      if (result.ok && "sessionId" in result.value) c.set("responseSession", result.value.sessionId);
      return result;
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
  app.get("/model", respondWithResult(c => use(c, async ({ dbAdapter, entitySchema }) => {
    const playgroundModel = await dbAdapter.query<{ sql: string; seeds: string }>(
      "SELECT sql, seeds FROM playground_model WHERE id = 1",
    );
    return success({
      ...entitySchema.toJSON(),
      ...playgroundModel.rows[0],
      readonlySql: readonlyDefaultSql,
    });
  })));
}
