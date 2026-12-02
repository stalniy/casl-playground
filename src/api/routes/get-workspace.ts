import type { UseSession } from '../authorization';
import type { Api } from '../context';
import { getAuthorizedWorkspace } from '../resource-queries';
import { identifier, validate } from '../validation';

export function registerGetWorkspace(app: Api, use: UseSession) {
  app.get('/workspaces/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    return c.json(await use(c, q => {
      const { sql, params } = q.predicate('read', 'Workspace');
      const workspace = getAuthorizedWorkspace(q, id, sql, params);
      q.check('read', 'Workspace', workspace);
      return workspace;
    }));
  });
}
