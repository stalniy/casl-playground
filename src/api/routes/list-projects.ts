import { projectColumns, projectFromRow } from '../../db/queries';
import type { UseSession } from '../authorization';
import type { Api } from '../context';

export function registerListProjects(app: Api, use: UseSession) {
  app.get('/projects', async c => c.json(await use(c, q => {
    const { sql, params } = q.predicate('read', 'Project');
    return q.all<Parameters<typeof projectFromRow>[0]>(
      `SELECT ${projectColumns} FROM projects WHERE (${sql}) ORDER BY rowid`, params,
    ).map(projectFromRow);
  })));
}
