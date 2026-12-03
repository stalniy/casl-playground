import { HTTPException } from 'hono/http-exception';
import { forbidden, type UseSession } from '../authorization';
import type { Api } from '../context';
import { identifier, validate } from '../validation';

export function registerDeleteWorkspace(app: Api, use: UseSession) {
  app.delete('/workspaces/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    await use(c, (q, commit) => {
      const { sql, params } = q.predicate('delete', 'Workspace');
      const relatedProjects = q.findAll('SELECT 1 FROM projects WHERE workspaceId = ? LIMIT 1', [id]);
      if (relatedProjects.length) {
        throw new HTTPException(409, { message: 'The workspace still contains projects.' });
      }

      const deletedWorkspaces = q.run(`DELETE FROM workspaces WHERE id = ? AND (${sql})`, [id, ...params]);
      if (deletedWorkspaces === 0) throw forbidden();
      commit();
    });
    return c.body(null, 204);
  });
}
