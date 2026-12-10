import { z } from 'zod';
import { roles } from '../../app/domain';
import { aclTypes } from '../../app/use-case/presets';
import type { Api } from '../context';
import { configSchema, type UseCases } from '../use-cases/store';
import { identifier, problem, validate, session, input, caseId, validated } from '../validation';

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
  app.put('/use-cases/:id/approach', async c => {
    const { approach } = validate(z.strictObject({ approach: z.enum(['denormalized', 'sql']) }), await input(c));
    return c.json(await cases.approach(session(c), caseId(c), c.env.trace, approach));
  });

  app.all('/use-cases/*', c => c.json({ error: 'Unknown use case endpoint.' }, 404));
}
