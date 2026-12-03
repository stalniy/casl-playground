import type { Database, SqlValue } from 'sql.js';
import type { Project } from '../app/domain';
import type { SqlTrace } from '../inspector/types';

export function queries(db: Database, trace: SqlTrace[], observe?: (statement: SqlTrace) => void) {
  function begin(sql: string, params: SqlValue[]) {
    const statement: SqlTrace = { sql, params };
    trace.push(statement);
    observe?.(statement);
    return statement;
  }

  return {
    findAll<T>(sql: string, params: SqlValue[] = []): T[] {
      const entry = begin(sql, params);
      try {
        const statement = db.prepare(sql, params);
        try {
          const rows: T[] = [];
          while (statement.step()) rows.push(statement.getAsObject() as T);
          entry.rows = rows.length;
          if (observe) entry.sample = rows.slice(0, 20);
          return rows;
        } finally {
          statement.free();
        }
      } catch (error) {
        entry.error = String(error);
        throw error;
      }
    },
    run(sql: string, params: SqlValue[] = [], count = true) {
      const entry = begin(sql, params);
      try {
        db.run(sql, params);
        if (count) entry.affected = db.getRowsModified();
        return entry.affected ?? 0;
      } catch (error) {
        entry.error = String(error);
        throw error;
      }
    },
  };
}

export const projectColumns = `projects.*,
  (SELECT json_group_array(json_object('userId', userId, 'role', role))
   FROM project_memberships WHERE projectId = projects.id) AS memberships`;

export type ProjectDto = Omit<Project, 'memberships' | 'projectAdminIds' | 'workspaceMemberIds'> &
  Record<'memberships' | 'projectAdminIds' | 'workspaceMemberIds', string>;

export function projectFromRow(row: ProjectDto): Project {
  return {
    ...row,
    projectAdminIds: JSON.parse(row.projectAdminIds),
    workspaceMemberIds: JSON.parse(row.workspaceMemberIds),
    memberships: JSON.parse(row.memberships),
  };
}
