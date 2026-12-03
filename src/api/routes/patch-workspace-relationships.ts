import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { forbidden, type UseSession } from '../authorization';
import type { Api } from '../context';
import { getAuthorizedWorkspace } from '../resource-queries';
import { body, identifier, validate } from '../validation';

const relationship = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('workspaceMember'), userId: identifier, enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('projectAdmin'), projectId: identifier, userId: identifier, enabled: z.boolean() }),
]);

export function registerPatchWorkspaceRelationships(app: Api, use: UseSession) {
  app.patch('/workspaces/:id/relationships', async c => {
    const id = validate(identifier, c.req.param('id'));
    const change = await body(c, relationship);
    if (!c.get('scenario').relationships) throw new HTTPException(404, { message: 'ReBAC enables relationship editing.' });
    await use(c, (q, commit) => {
      const { sql, params } = q.predicate('manage', 'Workspace');
      const workspace = getAuthorizedWorkspace(q, id, sql, params);
      q.check('manage', 'Workspace', workspace);
      const tenant = workspace.tenantId;
      if (!q.findAll('SELECT 1 FROM users WHERE id = ? AND tenantId = ?', [change.userId, tenant]).length) {
        throw new HTTPException(400, { message: 'The relationship user must belong to this tenant.' });
      }

      q.run('BEGIN', [], false);
      try {
        if (change.kind === 'workspaceMember') {
          if (change.enabled) {
            q.run('INSERT OR IGNORE INTO workspace_members VALUES (?, ?, ?)', [id, change.userId, tenant]);
          } else {
            q.run('DELETE FROM workspace_members WHERE workspaceId = ? AND userId = ?', [id, change.userId]);
          }
          q.run(`UPDATE projects SET workspaceMemberIds =
            (SELECT json_group_array(userId ORDER BY userId) FROM workspace_members WHERE workspaceId = ?)
            WHERE workspaceId = ? AND tenantId = ?`, [id, id, tenant]);
        } else {
          const projectId = change.projectId;
          if (!q.findAll('SELECT 1 FROM projects WHERE id = ? AND workspaceId = ? AND tenantId = ?', [projectId, id, tenant]).length) {
            throw forbidden();
          }
          if (change.enabled) {
            q.run("INSERT OR IGNORE INTO project_memberships VALUES (?, ?, ?, 'projectAdmin')", [projectId, change.userId, tenant]);
          } else {
            q.run('DELETE FROM project_memberships WHERE projectId = ? AND userId = ?', [projectId, change.userId]);
          }
          q.run(`UPDATE projects SET projectAdminIds =
            (SELECT json_group_array(userId ORDER BY userId) FROM project_memberships WHERE projectId = ?)
            WHERE id = ? AND workspaceId = ? AND tenantId = ?`, [projectId, projectId, id, tenant]);
        }
        q.run('COMMIT', [], false);
        commit();
      } catch (error) {
        q.run('ROLLBACK', [], false);
        throw error;
      }
    });
    return c.json({ updated: true });
  });
}
