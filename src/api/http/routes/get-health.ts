import { protocolVersion } from "../../../app/protocol.ts";
import type { Api } from "../context.ts";

export function registerGetHealth(app: Api) {
  app.get("/health", c => c.json({ service: "casl-playground", protocol: protocolVersion }));
}
