import type { AnyAbility } from '@casl/ability';
import type { SqlValue } from 'sql.js';
import type { Workspace } from '../../app/domain';
import type { createDbAdapter } from '../../db/createDbAdapter';
import type { Authorization } from './authorization';
import { failure, forbidden, success, type Result } from './result';
import type { userDirectoryService } from './user-directory';

type RelationshipChange =
  | { kind: 'workspaceMember'; userId: string; enabled: boolean }
  | { kind: 'projectAdmin'; projectId: string; userId: string; enabled: boolean };

export function workspaceService(
  q: ReturnType<typeof createDbAdapter>,
  authorization: Authorization,
  commit: () => void,
  users: Pick<ReturnType<typeof userDirectoryService>, 'belongsToTenant'>,
) {
  function find(id: string, sql: string, params: SqlValue[]) {
    return q.findAll<Workspace>(`SELECT * FROM workspaces WHERE id = ? AND (${sql})`, [id, ...params])[0];
  }

  return {
    list(ability: AnyAbility): Result<Workspace[]> {
      const { sql, params } = authorization.predicate(ability, 'read', 'Workspace');
      return success(q.findAll<Workspace>(`SELECT * FROM workspaces WHERE (${sql}) ORDER BY rowid`, params));
    },

    get(ability: AnyAbility, id: string): Result<Workspace> {
      const { sql, params } = authorization.predicate(ability, 'read', 'Workspace');
      const workspace = find(id, sql, params);
      return workspace ? success(workspace) : forbidden();
    },

    create(ability: AnyAbility, tenantId: string, { name }: Pick<Workspace, 'name'>): Result<Workspace> {
      if (!authorization.check(ability, 'create', 'Workspace')) return forbidden();

      const row = { id: crypto.randomUUID(), name, tenantId };
      if (!authorization.check(ability, 'create', 'Workspace', row, 'Proposed record')) return forbidden();

      q.run('INSERT INTO workspaces VALUES (?, ?, ?)', [row.id, row.name, row.tenantId]);
      commit();
      return success(row);
    },

    update(ability: AnyAbility, id: string, changes: Pick<Workspace, 'name'>): Result<{ id: string }> {
      const { sql, params } = authorization.predicate(ability, 'update', 'Workspace');
      const current = find(id, sql, params);
      if (!current || !authorization.check(ability, 'update', 'Workspace', { ...current, ...changes }, 'Proposed record')) {
        return forbidden();
      }

      const updatedRecords = q.run(`UPDATE workspaces SET name = ? WHERE id = ? AND (${sql})`, [changes.name, id, ...params]);
      if (!updatedRecords) return forbidden();
      commit();
      return success({ id });
    },

    delete(ability: AnyAbility, id: string): Result<void> {
      const { sql, params } = authorization.predicate(ability, 'delete', 'Workspace');
      const relatedProjects = q.findAll('SELECT 1 FROM projects WHERE workspaceId = ? LIMIT 1', [id]);
      if (relatedProjects.length) return failure('conflict', 'The workspace still contains projects.');

      const deletedWorkspaces = q.run(`DELETE FROM workspaces WHERE id = ? AND (${sql})`, [id, ...params]);
      if (deletedWorkspaces === 0) return forbidden();
      commit();
      return success(undefined);
    },

    updateRelationship(ability: AnyAbility, id: string, change: RelationshipChange): Result<{ updated: true }> {
      const { sql, params } = authorization.predicate(ability, 'manage', 'Workspace');
      const workspace = find(id, sql, params);
      if (!workspace) return forbidden();
      const tenant = workspace.tenantId;
      if (!users.belongsToTenant(change.userId, tenant)) {
        return failure('invalid', 'The relationship user must belong to this tenant.');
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
            q.run('ROLLBACK', [], false);
            return forbidden();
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
      } catch (error) {
        q.run('ROLLBACK', [], false);
        throw error;
      }
      commit();
      return success({ updated: true });
    },
  };
}
