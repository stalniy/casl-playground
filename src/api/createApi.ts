import { Hono } from "hono";
import { errorResponse, unexpectedErrorResponse } from "./error-response";
import type { PostgresSessions } from "./db/postgres-sessions";
import { findScenario } from "../scenarios";
import { persistenceHeader } from "../runtime/protocol";
import { bindSession } from "./session";
import type { Environment } from "./context";
import { identifier, validate } from "./validation";
import { registerGetHealth } from "./routes/get-health";
import { registerGetAbility } from "./routes/get-ability";
import { registerPutAbility } from "./routes/put-ability";
import { registerDeleteAbility } from "./routes/delete-ability";
import { registerListUsers } from "./routes/list-users";
import { registerEntities } from "./routes/entities";
import { registerGetModel, registerApplyModel, registerGenerateSeeds } from "./routes/model";
import { registerPostResetAll } from "./routes/post-reset-all";
import { registerGetDatabase } from "./routes/get-database";

export function createApi(basePath: string, sessions: PostgresSessions) {
  const app = new Hono<Environment>().basePath(basePath);
  app.onError(unexpectedErrorResponse);
  app.use("*", async (c, next) => {
    try {
      await next();
    }
    catch (error) {
      return unexpectedErrorResponse(error, c);
    }
  });
  app.notFound(c => c.json({ error: "Unknown playground endpoint." }, 404));
  registerGetHealth(app);

  app.use("*", async (c, next) => {
    const session = validate(identifier, c.req.header("x-playground-session"));
    if (!session.ok) return errorResponse(c, session.error);
    const scenario = findScenario(c.req.header("x-playground-scenario") ?? "");
    if (!scenario) return errorResponse(c, { kind: "invalid", message: "Unknown scenario." });
    c.set("session", session.value);
    c.set("scenario", scenario);
    const identity = validate(identifier, c.req.header("x-playground-identity"));
    if (!identity.ok) return errorResponse(c, identity.error);
    c.set("identity", identity.value);
    await next();
    c.header(persistenceHeader, sessions.persistenceFailed(session.value) ? "failed" : "ok");
  });

  const { use, useAuthorized } = bindSession(sessions);

  registerGetAbility(app, useAuthorized);
  registerPutAbility(app, use);
  registerDeleteAbility(app, use);
  registerListUsers(app, use);
  registerEntities(app, useAuthorized);
  registerGetModel(app, use);
  registerApplyModel(app, sessions);
  registerGenerateSeeds(app);
  registerPostResetAll(app, sessions);
  registerGetDatabase(app, useAuthorized);

  return app;
}
