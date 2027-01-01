import { invalidInput } from "./domain/errors.ts";
import { Hono } from "hono";
import { errorResponse, unexpectedErrorResponse } from "./http/responseUtils.ts";
import type { SessionService } from "./app/services/SessionService.ts";
import { findScenario } from "../app/scenarios.ts";
import { persistenceHeader } from "../app/protocol.ts";
import { bindSession } from "./http/bindSession.ts";
import type { Environment } from "./http/context.ts";
import { identifier, validate } from "./http/validation.ts";
import { registerGetHealth } from "./http/routes/get-health.ts";
import { registerGetAbility } from "./http/routes/get-ability.ts";
import { registerPutAbility } from "./http/routes/put-ability.ts";
import { registerListUsers } from "./http/routes/list-users.ts";
import { registerEntities } from "./http/routes/entities.ts";
import { registerGetSchema, registerApplySchema, registerGenerateSeeds, registerResetEverything } from "./http/routes/entity-schema.ts";
import { registerGetDatabase } from "./http/routes/get-database.ts";

export function createApi(basePath: string, sessions: SessionService) {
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
    const sessionHeader = "x-playground-session";
    const session = validate(identifier, c.req.header(sessionHeader), { code: "invalid_header", header: sessionHeader });
    if (!session.ok) return errorResponse(c, session.error);

    const scenario = findScenario(c.req.header("x-playground-scenario") ?? "");
    if (!scenario) return errorResponse(c, invalidInput({ code: "unknown_scenario", message: "Unknown scenario." }));

    c.set("session", session.value);
    c.set("scenario", scenario);

    const identityHeader = "x-playground-identity";
    const identity = validate(identifier, c.req.header(identityHeader), { code: "invalid_header", header: identityHeader });
    if (!identity.ok) return errorResponse(c, identity.error);

    c.set("identity", identity.value);

    await next();
    c.header(persistenceHeader, sessions.persistenceFailed(session.value) ? "failed" : "ok");
  });

  const { use, useAuthorized } = bindSession(sessions);

  registerPutAbility(app, use);
  registerListUsers(app, use);
  registerGetSchema(app, use);
  registerApplySchema(app, use);
  registerGenerateSeeds(app, use);
  registerResetEverything(app, use);
  registerGetDatabase(app, use);

  registerGetAbility(app, useAuthorized);
  registerEntities(app, useAuthorized);

  return app;
}
