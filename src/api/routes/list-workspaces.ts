import type { Workspace } from '../../app/domain';
import type { UseSession } from '../authorization';
import type { Api } from '../context';

export function registerListWorkspaces(app: Api, use: UseSession) {
  app.get('/workspaces', async c => c.json(await use(c, q => {
    const { sql, params } = q.predicate('read', 'Workspace');
    return q.findAll<Workspace>(`SELECT * FROM workspaces WHERE (${sql}) ORDER BY rowid`, params);
  })));
}
