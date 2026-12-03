import { body, workspaceUpdate } from '../validation';
import type { UseSession } from '../authorization';
import type { Api } from '../context';

export function registerPostWorkspace(app: Api, use: UseSession) {
  app.post('/workspaces', async c => {
    const data = await body(c, workspaceUpdate);
    const workspace = await use(c, (q, commit) => {
      q.check('create', 'Workspace');

      const row = {
        id: crypto.randomUUID(),
        name: data.name,
        tenantId: q.user.tenantId
      };
      q.check('create', 'Workspace', row, 'Proposed record');
      q.run('INSERT INTO workspaces VALUES (?, ?, ?)', [row.id, row.name, row.tenantId]);
      commit();
      return row;
    });
    return c.json(workspace, 201);
  });
}
