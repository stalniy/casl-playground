import { HTTPException } from 'hono/http-exception';
import { forbidden, type UseSession } from '../authorization';
import type { Api } from '../context';
import { getAuthorizedWorkspace } from '../resource-queries';
import { identifier, validate } from '../validation';

export function registerDeleteWorkspace(app: Api, use: UseSession) {
  app.delete('/workspaces/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    await use(c, (q, commit) => {
      const { sql, params } = q.predicate('delete', 'Workspace');
      const workspace = getAuthorizedWorkspace(q, id, sql, params);
      q.check('delete', 'Workspace', workspace);
      if (q.all('SELECT 1 FROM projects WHERE workspaceId = ? LIMIT 1', [id]).length) {
        throw new HTTPException(409, { message: 'The workspace still contains projects.' });
      }
      if (!q.run(`DELETE FROM workspaces WHERE id = ? AND (${sql})`, [id, ...params])) throw forbidden();
      commit();
    });
    return c.body(null, 204);
  });
}
