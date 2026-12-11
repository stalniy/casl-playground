import { EvaluationError } from "../auth/evaluation";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { PostgresSessions } from "./db/postgres-sessions";
import { findScenario } from "../scenarios";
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
import { registerPostReset } from "./routes/post-reset";
import { registerPostResetAll } from "./routes/post-reset-all";
import { registerGetDatabase } from "./routes/get-database";

export function createApi(basePath: string, sessions: PostgresSessions) {
  const app = new Hono<Environment>().basePath(basePath);
  app.onError((error, c) => {
    if (error instanceof EvaluationError)
      return c.json({ error: error.message, code: error.code }, error.status);
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    console.error("CASL Playground API", error);
    return c.json({ error: `Playground database request failed. ${error.message}` }, 500);
  });
  app.notFound(c => c.json({ error: "Unknown playground endpoint." }, 404));
  registerGetHealth(app);

  app.use("*", async (c, next) => {
    const session = validate(identifier, c.req.header("x-playground-session"));
    const scenario = findScenario(c.req.header("x-playground-scenario") ?? "");
    if (!scenario) throw new HTTPException(400, { message: "Unknown scenario." });
    c.set("session", session);
    c.set("scenario", scenario);
    c.set("identity", validate(identifier, c.req.header("x-playground-identity")));
    await next();
  });

  const use = bindSession(sessions);

  registerGetAbility(app, use);
  registerPutAbility(app, use);
  registerDeleteAbility(app, use);
  registerListUsers(app, use);
  registerEntities(app, use);
  registerGetModel(app, use);
  registerApplyModel(app, sessions);
  registerGenerateSeeds(app, sessions);
  registerPostReset(app, sessions);
  registerPostResetAll(app, sessions);
  registerGetDatabase(app, use);
  return app;
}
