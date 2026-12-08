import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { roles } from '../../app/domain';
import type { Api, ApiContext } from '../context';
import { identifier, validate } from '../validation';
import { aclTypes } from '../../app/use-case/presets';
import { abilityFor } from '../../app/use-case/policy';
import { executeRecord, problem } from './records';
import { configSchema, type UseCases } from './store';
import type { CrudAction } from '../../app/use-case/types';

const preset = z.enum(Object.keys(aclTypes) as (keyof typeof aclTypes)[]);
const applySchema = z.strictObject({
  config: configSchema,
  revision: z.string().optional(),
  confirmed: z.boolean().optional(),
  defaultPolicy: z.boolean().optional(),
  policy: z.string().optional(),
  preset: preset.optional(),
});
const userInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
  role: z.enum(roles),
  tenantId: identifier,
});

async function input(c: ApiContext) {
  return c.req.json().catch(() => problem(400, 'Expected a JSON request body.'));
}

function session(c: ApiContext) {
  return validate(identifier, c.req.header('x-playground-session'));
}

function caseId(c: ApiContext) {
  return validate(identifier, c.req.param('id'));
}

async function validated<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    return problem(422, error instanceof Error ? error.message : String(error));
  }
}

export function registerUseCases(app: Api, cases: UseCases) {
  app.post('/use-cases/starter', async c => {
    const { type } = validate(z.strictObject({ type: preset }), await input(c));
    return c.json(await cases.starter(session(c), c.env.trace, type));
  });
  app.get('/use-cases', async c => c.json(await cases.list(session(c))));
  app.get('/use-cases/users', async c => c.json(await cases.listUsers(session(c))));
  app.post('/use-cases/users', async c => {
    const data = validate(userInput, await input(c));
    return c.json(await cases.createUser(session(c), data), 201);
  });
  app.post('/use-cases/import', async c => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 16)) !== 'SQLite format 3\0') problem(422, 'Invalid SQLite database file.');
    return c.json(await validated(() => cases.import(session(c), bytes)), 201);
  });
  app.get('/use-cases/:id', async c => c.json(await cases.get(session(c), caseId(c))));
  app.put('/use-cases/:id', async c => {
    const { config, ...options } = validate(applySchema, await input(c));
    return c.json(await validated(() => cases.apply(session(c), caseId(c), config, c.env.trace, options)));
  });
  app.get('/use-cases/:id/database', async c => {
    const bytes = await cases.export(session(c), caseId(c));
    return c.body(new Uint8Array(bytes), 200, { 'content-type': 'application/vnd.sqlite3' });
  });
  app.put('/use-cases/:id/policy', async c => {
    const { source } = validate(z.strictObject({ source: z.string() }), await input(c));
    return c.json(await validated(() => cases.policy(session(c), caseId(c), c.env.trace, source)));
  });
  app.delete('/use-cases/:id/policy', async c => c.json(await cases.policy(session(c), caseId(c), c.env.trace)));

  const records = async (c: ApiContext) => {
    const name = c.req.param('model');
    const id = c.req.param('record');
    const trace = c.env.trace;
    const requested = c.req.header('x-playground-identity') ?? '';
    const user = await cases.findUser(session(c), requested) ?? null;
    trace.steps.push({ kind: 'identity', requested, user });
    if (!user) throw new HTTPException(401, { message: 'Unknown use case identity.' });

    let action: CrudAction;
    switch (c.req.method) {
      case 'GET': action = 'read'; break;
      case 'POST':
        if (id !== undefined) return problem(405, 'Send create requests to the model collection.');
        action = 'create'; break;
      case 'PATCH':
      case 'DELETE':
        if (id === undefined) return problem(405, 'This request requires a record identifier.');
        action = c.req.method === 'PATCH' ? 'update' : 'delete'; break;
      default: return problem(405, 'Use GET, POST, PATCH, or DELETE for record requests.');
    }
    const body = action === 'create' || action === 'update' ? await input(c) : undefined;
    const result = await cases.use(session(c), caseId(c), trace, async (connection, useCase, save) => {
      const model = useCase.models.find(model => model.name === name);
      if (!model) return problem(404, `Unknown model ${name} in the active schema.`);
      const context = { connection, models: useCase.models, ability: abilityFor(useCase.policy, user), trace };
      const result = await validated(() => executeRecord(context, model, action, id, body));
      if (action !== 'read') save();
      return result;
    });
    if (action === 'delete') return c.body(null, 204);
    return c.json(result!, action === 'create' ? 201 : 200);
  };
  app.all('/use-cases/:id/records/:model', records);
  app.all('/use-cases/:id/records/:model/:record', records);
  app.all('/use-cases/*', c => c.json({ error: 'Unknown use case endpoint.' }, 404));
}
