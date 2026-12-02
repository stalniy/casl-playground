import type { UseSession } from '../authorization';
import type { Api } from '../context';
import { getAuthorizedProject } from '../resource-queries';
import { identifier, validate } from '../validation';

export function registerGetProject(app: Api, use: UseSession) {
  app.get('/projects/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    return c.json(await use(c, q => {
      const { sql, params } = q.predicate('read', 'Project');
      const project = getAuthorizedProject(q, id, sql, params);
      q.check('read', 'Project', project);
      return project;
    }));
  });
}
