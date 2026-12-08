import { Hono } from 'hono';
import { registerUseCases } from './use-cases/routes';
import type { UseCases } from './use-cases/store';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { DatabaseSessions } from './db/session-store';
import { findScenario } from '../scenarios';
import { bindSession } from './session';
import type { Environment } from './context';
import { identifier, validate } from './validation';
import { registerGetHealth } from './routes/get-health';
import { registerGetAbility } from './routes/get-ability';
import { registerPutAbility } from './routes/put-ability';
import { registerDeleteAbility } from './routes/delete-ability';
import { registerListUsers } from './routes/list-users';
import { registerPostUser } from './routes/post-user';
import { registerListProjects } from './routes/list-projects';
import { registerGetProject } from './routes/get-project';
import { registerDeleteProject } from './routes/delete-project';
import { registerPatchProject } from './routes/patch-project';
import { registerListWorkspaces } from './routes/list-workspaces';
import { registerGetWorkspace } from './routes/get-workspace';
import { registerDeleteWorkspace } from './routes/delete-workspace';
import { registerPatchWorkspace } from './routes/patch-workspace';
import { registerPostWorkspace } from './routes/post-workspace';
import { registerPostProject } from './routes/post-project';
import { registerPatchWorkspaceRelationships } from './routes/patch-workspace-relationships';
import { registerPostReset } from './routes/post-reset';
import { registerPostResetAll } from './routes/post-reset-all';
import { registerGetDatabase } from './routes/get-database';

export function createApi(basePath: string, sessions: DatabaseSessions, useCases?: UseCases) {
  const app = new Hono<Environment>().basePath(basePath);
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    console.error('CASL Playground API', error);
    return c.json({ error: `Playground database request failed. ${error.message}` }, 500);
  });
  app.notFound(c => c.json({ error: 'Unknown playground endpoint.' }, 404));
  registerGetHealth(app);
  if (useCases) registerUseCases(app, useCases);

  app.use('*', async (c, next) => {
    const session = validate(identifier, c.req.header('x-playground-session'));
    const scenario = findScenario(c.req.header('x-playground-scenario') ?? '');
    if (!scenario) throw new HTTPException(400, { message: 'Unknown scenario.' });
    const mode = validate(z.enum(['sql', 'denormalized']), c.req.header('x-playground-relationships') ?? 'denormalized');
    c.set('session', session);
    c.set('scenario', scenario);
    c.set('identity', validate(identifier, c.req.header('x-playground-identity')));
    c.set('mode', mode);
    await next();
  });

  const use = bindSession(sessions);
  // The editor is a simulation control like reset. Resource requests never accept policy overrides.
  registerGetAbility(app, use);
  registerPutAbility(app, use);
  registerDeleteAbility(app, use);
  registerListUsers(app, use);
  registerPostUser(app, use);
  registerListProjects(app, use);
  registerGetProject(app, use);
  registerDeleteProject(app, use);
  registerPatchProject(app, use);
  registerListWorkspaces(app, use);
  registerGetWorkspace(app, use);
  registerDeleteWorkspace(app, use);
  registerPatchWorkspace(app, use);
  registerPostWorkspace(app, use);
  registerPostProject(app, use);
  registerPatchWorkspaceRelationships(app, use);
  registerPostReset(app, sessions);
  registerPostResetAll(app, sessions);
  registerGetDatabase(app, use);
  return app;
}
