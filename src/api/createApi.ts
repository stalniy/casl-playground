import { Hono } from "hono";
import { errorResponse, unexpectedErrorResponse } from "./http/error-response";
import type { PostgresSessions } from "./infrastructure/db/postgres-sessions";
import { findScenario } from "../app/scenarios";
import { persistenceHeader } from "../app/protocol";
import { bindSession } from "./http/session";
import type { Environment } from "./http/context";
import { identifier, validate } from "./http/validation";
import { registerGetHealth } from "./http/routes/get-health";
import { registerGetAbility } from "./http/routes/get-ability";
import { registerPutAbility } from "./http/routes/put-ability";
import { registerDeleteAbility } from "./http/routes/delete-ability";
import { registerListUsers } from "./http/routes/list-users";
import { registerEntities } from "./http/routes/entities";
import { registerGetModel, registerApplyModel, registerGenerateSeeds } from "./http/routes/model";
import { registerPostResetAll } from "./http/routes/post-reset-all";
import { registerGetDatabase } from "./http/routes/get-database";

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
    c.header(persistenceHeader, sessions.persistenceFailed(c.get("responseSession") ?? session.value) ? "failed" : "ok");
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
