import type { Api } from '../context';
import type { UseSession } from '../session';
import { identifier, validate } from '../validation';

export function registerDeleteWorkspace(app: Api, use: UseSession) {
  app.delete('/workspaces/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    await use(c, ({ ability, workspaces }) => workspaces.delete(ability, id));
    return c.body(null, 204);
  });
}
