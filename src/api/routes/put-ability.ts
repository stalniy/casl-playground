import { z } from 'zod';
import { maxAbilitySourceLength } from '../../auth/edited-ability';
import { body } from '../validation';
import { validatePolicyForUsers, type UseSession } from '../authorization';
import type { Api } from '../context';

export function registerPutAbility(app: Api, use: UseSession) {
  app.put('/ability', async c => {
    const { source } = await body(c, z.strictObject({ source: z.string().max(maxAbilitySourceLength) }));
    await use(c, (q, commit) => {
      validatePolicyForUsers(source, c.get('scenario').id, q.listUsers());
      q.run('INSERT INTO playground_policy VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET source = excluded.source', [source]);
      commit();
    });
    return c.json({ source });
  });
}
