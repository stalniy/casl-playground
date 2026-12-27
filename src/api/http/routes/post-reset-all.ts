import type { PostgresSessions } from "../../infrastructure/db/postgres-sessions";
import type { Api } from "../context";

export function registerPostResetAll(app: Api, sessions: PostgresSessions) {
  app.post("/reset-all", async (c) => {
    const result = await sessions.resetAll();
    c.set("responseSession", result.sessionId);
    return c.json(result);
  });
}
