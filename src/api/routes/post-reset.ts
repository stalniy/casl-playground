import type { PostgresSessions } from "../db/postgres-sessions";
import type { Api } from "../context";

export function registerPostReset(app: Api, sessions: PostgresSessions) {
  app.post("/reset", async (c) => {
    await sessions.reset(c.get("session"), c.get("scenario"));
    return c.body(null, 204);
  });
}
