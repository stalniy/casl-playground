import type { Api } from '../context';
import type { UseSession } from '../session';
import { identifier, validate } from '../validation';

export function registerGetWorkspace(app: Api, use: UseSession) {
  app.get('/workspaces/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    return c.json(await use(c, ({ ability, workspaces }) => workspaces.get(ability, id)));
  });
}
