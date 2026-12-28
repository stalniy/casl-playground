import type { SessionService } from "../../application/sessionService";
import type { Api } from "../context";

export function registerPostResetAll(app: Api, sessions: SessionService) {
  app.post("/reset-all", async (c) => {
    await sessions.resetAll(c.get("session"));
    return c.body(null, 204);
  });
}
