import { z } from 'zod';
import { forbidden, type UseSession } from '../authorization';
import { body, identifier, name } from '../validation';
import type { Api } from '../context';

export function registerPostProject(app: Api, use: UseSession) {
  app.post('/projects', async c => {
    const data = await body(c, z.strictObject({ name, workspaceId: identifier }));
    const project = await use(c, (q, commit) => {
      q.check('create', 'Project');

      const parent = q.findAll<{ members: string }>(`
        SELECT
        (SELECT json_group_array(userId ORDER BY userId)
        FROM workspace_members WHERE workspaceId = workspaces.id) AS members
        FROM workspaces
        WHERE id = ? AND tenantId = ?`, [data.workspaceId, q.user.tenantId])[0];
      if (!parent) throw forbidden();
      const row = {
        ...data,
        id: crypto.randomUUID(),
        tenantId: q.user.tenantId,
        status: 'planning' as const,
        projectAdminIds: [],
        workspaceMemberIds: JSON.parse(parent.members) as string[],
        memberships: []
      };
      q.check('create', 'Project', row, 'Proposed record');
      q.run("INSERT INTO projects VALUES (?, ?, ?, ?, ?, '[]', ?)",
        [row.id, row.name, row.tenantId, row.workspaceId, row.status, parent.members]);
      commit();
      return row.id;
    });
    return c.json({ id: project }, 201);
  });
}
