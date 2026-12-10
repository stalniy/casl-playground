import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { registerUseCases } from './routes/routes';
import type { UseCases } from './use-cases/store';
import type { Environment } from './context';
import { registerGetHealth } from './routes/get-health';
import { registerCRUDRecords } from './routes/crud-records';

export function createApi(basePath: string, useCases: UseCases) {
  const app = new Hono<Environment>().basePath(basePath);
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    console.error('CASL Playground API', error);
    return c.json({ error: `Playground database request failed. ${error.message}` }, 500);
  });
  app.notFound(c => c.json({ error: 'Unknown playground endpoint.' }, 404));
  registerGetHealth(app);
  registerCRUDRecords(app, useCases);
  registerUseCases(app, useCases);
  return app;
}
