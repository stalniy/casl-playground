import { projectColumns, projectFromRow } from '../../db/queries';
import type { UseSession } from '../authorization';
import type { Api } from '../context';
import { identifier, validate } from '../validation';

export function registerListProjects(app: Api, use: UseSession) {
  app.get('/projects', async c => c.json(await use(c, q => {
    const workspaceId = validate(identifier.optional(), c.req.query('workspaceId'));
    const { sql, params } = q.predicate('read', 'Project');
    return q.all<Parameters<typeof projectFromRow>[0]>(
      `SELECT ${projectColumns} FROM projects WHERE (${sql})${workspaceId ? ' AND workspaceId = ?' : ''} ORDER BY rowid`,
      workspaceId ? [...params, workspaceId] : params,
    ).map(projectFromRow);
  })));
}
