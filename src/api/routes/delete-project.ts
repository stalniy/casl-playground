import { forbidden, type UseSession } from '../authorization';
import type { Api } from '../context';
import { getAuthorizedProject } from '../resource-queries';
import { identifier, validate } from '../validation';

export function registerDeleteProject(app: Api, use: UseSession) {
  app.delete('/projects/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    await use(c, (q, commit) => {
      const { sql, params } = q.predicate('delete', 'Project');
      const project = getAuthorizedProject(q, id, sql, params);
      q.check('delete', 'Project', project);
      if (!q.run(`DELETE FROM projects WHERE id = ? AND (${sql})`, [id, ...params])) throw forbidden();
      commit();
    });
    return c.body(null, 204);
  });
}
