import { z } from "zod";
import type { PostgresSessions } from "../db/postgres-sessions";
import type { UseSession } from "../session";
import type { Api } from "../context";
import { readonlyDefaultSql } from "../db/postgres-schema";
import { body } from "../validation";
import { generateModelSeeds } from "../services/model";

const input = z.strictObject({
  sql: z.string().min(1).max(100_000),
  seeds: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});
export function registerApplyModel(app: Api, sessions: PostgresSessions) {
  for (const [path, method, save] of [
    ["/model/validate", "post", false],
    ["/model", "put", true],
  ] as const) {
    app[method](path, async (c) => {
      const { sql, seeds } = await body(c, input);
      try {
        return c.json(await sessions.apply(c.get("session"), sql, seeds, save));
      }
      catch (error) {
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    });
  }
}

export function registerGenerateSeeds(app: Api) {
  app.post("/model/generate-seeds", async (c) => {
    const { sql } = await body(c, z.strictObject({ sql: z.string().min(1).max(100_000) }));
    try {
      return c.json(await generateModelSeeds(sql));
    }
    catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
  });
}

export function registerGetModel(app: Api, use: UseSession) {
  app.get("/model", async c => c.json(await use(c, async ({ dbAdapter, entitySchema }) => {
    const playgroundModel = await dbAdapter.query<{ sql: string; seeds: string }>(
      "SELECT sql, seeds FROM playground_model WHERE id = 1",
    );
    return {
      ...entitySchema.toJSON(),
      ...playgroundModel.rows[0],
      readonlySql: readonlyDefaultSql,
    };
  })));
}
