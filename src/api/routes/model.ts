import { z } from "zod";
import type { DatabaseSessions } from "../db/session-store";
import type { Api } from "../context";
import { body } from "../validation";

const input = z.strictObject({
  sql: z.string().min(1).max(100_000),
  seeds: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});
export function registerApplyModel(app: Api, sessions: DatabaseSessions) {
  app.post("/model/validate", async (c) => {
    const { sql, seeds } = await body(c, input);
    try {
      return c.json(await sessions.apply(c.get("session"), c.get("scenario"), sql, seeds, false));
    }
    catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
  });
  app.put("/model", async (c) => {
    const { sql, seeds } = await body(c, input);
    try {
      return c.json(await sessions.apply(c.get("session"), c.get("scenario"), sql, seeds));
    }
    catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
  });
}
export function registerGenerateSeeds(app: Api, sessions: DatabaseSessions) {
  app.post("/model/generate-seeds", async (c) => {
    const { sql } = await body(c, z.strictObject({ sql: z.string().min(1).max(100_000) }));
    try {
      return c.json(await sessions.generate(sql));
    }
    catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
  });
}
