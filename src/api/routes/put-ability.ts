import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { compileEditedAbility, maxAbilitySourceLength } from '../../auth/edited-ability';
import { accessibleBy } from '../../db/predicate';
import { body } from '../validation';
import type { UseSession } from '../authorization';
import type { Api } from '../context';

export function registerPutAbility(app: Api, use: UseSession) {
  app.put('/ability', async c => {
    const { source } = await body(c, z.strictObject({ source: z.string().max(maxAbilitySourceLength) }));
    const scenario = c.get('scenario');
    try {
      const define = compileEditedAbility(source, scenario.id);
      for (const user of scenario.seed.identities) {
        for (const mode of ['denormalized', 'sql'] as const) {
          const ability = define(user, mode);
          for (const type of ['Project', 'Workspace'] as const) {
            for (const action of ['read', 'create', 'update', 'delete', 'manage'] as const) {
              accessibleBy(ability, scenario.id, action, type);
            }
          }
        }
      }
    } catch (error) {
      throw new HTTPException(400, { message: error instanceof Error ? error.message : String(error) });
    }
    await use(c, (q, commit) => {
      q.run('INSERT INTO playground_policy VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET source = excluded.source', [source]);
      commit();
    });
    return c.json({ source });
  });
}
