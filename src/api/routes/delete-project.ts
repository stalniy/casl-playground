import { forbidden, type UseSession } from '../authorization';
import type { Api } from '../context';
import { identifier, validate } from '../validation';

export function registerDeleteProject(app: Api, use: UseSession) {
  app.delete('/projects/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    await use(c, (q, commit) => {
      const { sql, params } = q.predicate('delete', 'Project');
      const deletedRows = q.run(`DELETE FROM projects WHERE id = ? AND (${sql})`, [id, ...params]);
      if (deletedRows === 0) throw forbidden();
      commit();
    });
    return c.body(null, 204);
  });
}
