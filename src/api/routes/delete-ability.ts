import type { UseSession } from '../authorization';
import type { Api } from '../context';

export function registerDeleteAbility(app: Api, use: UseSession) {
  app.delete('/ability', async c => {
    await use(c, (q, commit) => {
      q.run('DELETE FROM playground_policy WHERE id = 1');
      commit();
    });
    return c.body(null, 204);
  });
}
