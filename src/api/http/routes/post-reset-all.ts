import type { SessionService } from "../../app/services/sessionService";
import type { Api } from "../context";

export function registerPostResetAll(app: Api, sessions: SessionService) {
  app.post("/reset-all", async (c) => {
    await sessions.resetAll(c.get("session"));
    return c.body(null, 204);
  });
}
