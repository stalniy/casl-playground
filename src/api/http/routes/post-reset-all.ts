import type { PostgresSessions } from "../../infrastructure/db/postgres-sessions";
import type { Api } from "../context";

export function registerPostResetAll(app: Api, sessions: PostgresSessions) {
  app.post("/reset-all", async (c) => {
    await sessions.resetAll(c.get("session"));
    return c.body(null, 204);
  });
}
