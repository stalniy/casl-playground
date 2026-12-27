import { protocolVersion } from "../../../runtime/protocol";
import type { Api } from "../context";

export function registerGetHealth(app: Api) {
  app.get("/health", c => c.json({ service: "casl-playground", protocol: protocolVersion }));
}
