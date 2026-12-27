import { protocolVersion } from "../../../app/protocol";
import type { Api } from "../context";

export function registerGetHealth(app: Api) {
  app.get("/health", c => c.json({ service: "casl-playground", protocol: protocolVersion }));
}
