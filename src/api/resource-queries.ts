import type { SqlValue } from 'sql.js';
import type { Workspace } from '../app/domain';
import { projectColumns, projectFromRow } from '../db/queries';
import { forbidden, type AuthorizedQueries } from './authorization';

export function getAuthorizedProject(q: AuthorizedQueries, id: string, sql: string, params: SqlValue[]) {
  const project = q.findAll<Parameters<typeof projectFromRow>[0]>(
    `SELECT ${projectColumns} FROM projects WHERE id = ? AND (${sql})`, [id, ...params],
  ).map(projectFromRow)[0];
  if (!project) throw forbidden();
  return project;
}

export function getAuthorizedWorkspace(q: AuthorizedQueries, id: string, sql: string, params: SqlValue[]) {
  const workspace = q.findAll<Workspace>(`SELECT * FROM workspaces WHERE id = ? AND (${sql})`, [id, ...params])[0];
  if (!workspace) throw forbidden();
  return workspace;
}
