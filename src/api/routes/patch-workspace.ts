import type { UseSession } from '../session';
import type { Api } from '../context';
import { body, identifier, validate, workspaceUpdate } from '../validation';

export function registerPatchWorkspace(app: Api, use: UseSession) {
  app.patch('/workspaces/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    const changes = await body(c, workspaceUpdate);
    return c.json(await use(c, ({ ability, workspaces }) => workspaces.update(ability, id, changes)));
  });
}
