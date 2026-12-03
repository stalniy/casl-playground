import type { UseSession } from '../session';
import type { Api } from '../context';

export function registerListWorkspaces(app: Api, use: UseSession) {
  app.get('/workspaces', async c => c.json(await use(c, ({ ability, workspaces }) => workspaces.list(ability))));
}
