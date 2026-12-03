import type { AnyAbility } from '@casl/ability';
import type { SqlValue } from 'sql.js';
import type { Project } from '../../app/domain';
import type { createDbAdapter } from '../../db/createDbAdapter';
import type { Authorization } from './authorization';
import { forbidden, success, type Result } from './result';

const projectColumns = `projects.*,
  (SELECT json_group_array(json_object('userId', userId, 'role', role))
   FROM project_memberships WHERE projectId = projects.id) AS memberships`;

type ProjectRow = Omit<Project, 'memberships' | 'projectAdminIds' | 'workspaceMemberIds'> &
  Record<'memberships' | 'projectAdminIds' | 'workspaceMemberIds', string>;

function projectFromRow(row: ProjectRow): Project {
  return {
    ...row,
    projectAdminIds: JSON.parse(row.projectAdminIds),
    workspaceMemberIds: JSON.parse(row.workspaceMemberIds),
    memberships: JSON.parse(row.memberships),
  };
}

export function projectService(q: ReturnType<typeof createDbAdapter>, authorization: Authorization, commit: () => void) {
  function find(id: string, sql: string, params: SqlValue[]) {
    return q.findAll<ProjectRow>(
      `SELECT ${projectColumns} FROM projects WHERE id = ? AND (${sql})`, [id, ...params],
    ).map(projectFromRow)[0];
  }

  return {
    list(ability: AnyAbility, workspaceId?: string): Result<Project[]> {
      const { sql, params } = authorization.predicate(ability, 'read', 'Project');
      return success(q.findAll<ProjectRow>(
        `SELECT ${projectColumns} FROM projects WHERE (${sql})${workspaceId ? ' AND workspaceId = ?' : ''} ORDER BY rowid`,
        workspaceId ? [...params, workspaceId] : params,
      ).map(projectFromRow));
    },

    get(ability: AnyAbility, id: string): Result<Project> {
      const { sql, params } = authorization.predicate(ability, 'read', 'Project');
      const project = find(id, sql, params);
      return project ? success(project) : forbidden();
    },

    create(ability: AnyAbility, tenantId: string, data: Pick<Project, 'name' | 'workspaceId'>): Result<{ id: string }> {
      if (!authorization.check(ability, 'create', 'Project')) return forbidden();

      const parent = q.findAll<{ members: string }>(`
        SELECT
        (SELECT json_group_array(userId ORDER BY userId)
        FROM workspace_members WHERE workspaceId = workspaces.id) AS members
        FROM workspaces
        WHERE id = ? AND tenantId = ?`, [data.workspaceId, tenantId])[0];
      if (!parent) return forbidden();

      const row: Project = {
        ...data,
        id: crypto.randomUUID(),
        tenantId,
        status: 'planning',
        projectAdminIds: [],
        workspaceMemberIds: JSON.parse(parent.members),
        memberships: [],
      };
      if (!authorization.check(ability, 'create', 'Project', row, 'Proposed record')) return forbidden();

      q.run("INSERT INTO projects VALUES (?, ?, ?, ?, ?, '[]', ?)",
        [row.id, row.name, row.tenantId, row.workspaceId, row.status, parent.members]);
      commit();
      return success({ id: row.id });
    },

    update(ability: AnyAbility, id: string, changes: Partial<Pick<Project, 'name' | 'status'>>): Result<{ id: string }> {
      const { sql, params } = authorization.predicate(ability, 'update', 'Project');
      const current = find(id, sql, params);
      if (!current || !authorization.check(ability, 'update', 'Project', { ...current, ...changes }, 'Proposed record')) {
        return forbidden();
      }

      const assignments: string[] = [];
      const values: SqlValue[] = [];
      if (changes.name !== undefined) {
        assignments.push('name = ?');
        values.push(changes.name);
      }
      if (changes.status !== undefined) {
        assignments.push('status = ?');
        values.push(changes.status);
      }

      const updatedRecords = q.run(`UPDATE projects SET ${assignments.join(', ')} WHERE id = ? AND (${sql})`, [...values, id, ...params]);
      if (updatedRecords === 0) return forbidden();
      commit();
      return success({ id });
    },

    delete(ability: AnyAbility, id: string): Result<void> {
      const { sql, params } = authorization.predicate(ability, 'delete', 'Project');
      const deletedRows = q.run(`DELETE FROM projects WHERE id = ? AND (${sql})`, [id, ...params]);
      if (deletedRows === 0) return forbidden();
      commit();
      return success(undefined);
    },
  };
}
