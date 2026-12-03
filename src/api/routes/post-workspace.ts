import { body, workspaceUpdate } from '../validation';
import type { UseSession } from '../session';
import type { Api } from '../context';

export function registerPostWorkspace(app: Api, use: UseSession) {
  app.post('/workspaces', async c => {
    const data = await body(c, workspaceUpdate);
    const workspace = await use(c, ({ ability, user, workspaces }) => workspaces.create(ability, user.tenantId, data));
    return c.json(workspace, 201);
  });
}
