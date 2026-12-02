import type { UseSession } from '../authorization';
import type { Api } from '../context';

export function registerGetAbility(app: Api, use: UseSession) {
  app.get('/ability', async c => c.json(await use(c, q => ({ source: q.source }))));
}
