import { HTTPException } from 'hono/http-exception';
import { abilityFor } from '../../app/use-case/policy';
import type { CrudAction } from '../../app/use-case/types';
import type { Api, ApiContext } from '../context';
import { executeRecord } from '../use-cases/records';
import { UseCases } from '../use-cases/store';
import { caseId, input, problem, session, validated } from '../validation';

export function registerCRUDRecords(app: Api, cases: UseCases) {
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
      case 'GET':
        action = 'read';
        break;
      case 'POST':
        if (id !== undefined) return problem(405, 'Send create requests to the model collection.');
        action = 'create';
        break;
      case 'PATCH':
      case 'DELETE':
        if (id === undefined) return problem(405, 'This request requires a record identifier.');
        action = c.req.method === 'PATCH' ? 'update' : 'delete';
        break;
      default:
        return problem(405, 'Use GET, POST, PATCH, or DELETE for record requests.');
    }
    const body = action === 'create' || action === 'update' ? await input(c) : undefined;
    const result = await cases.use(session(c), caseId(c), trace, async (connection, useCase, save) => {
      const model = useCase.models.find(model => model.name === name);
      if (!model) return problem(404, `Unknown model ${name} in the active schema.`);
      const context = { connection, models: useCase.models, ability: abilityFor(useCase.policy, user, [user], 'sql'), trace };
      const result = await validated(() => executeRecord(context, model, action, id, body));
      if (action !== 'read') save();
      return result;
    });
    if (action === 'delete') return c.body(null, 204);
    return c.json(result!, action === 'create' ? 201 : 200);
  };
  app.all('/use-cases/:id/records/:model', records);
  app.all('/use-cases/:id/records/:model/:record', records);
}
