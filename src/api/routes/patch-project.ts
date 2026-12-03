import { z } from 'zod';
import type { SqlValue } from 'sql.js';
import { forbidden, type UseSession } from '../authorization';
import type { Api } from '../context';
import { getAuthorizedProject } from '../resource-queries';
import { body, identifier, name, validate } from '../validation';

const status = z.enum(['active', 'planning', 'archived']);
const projectUpdate = z.strictObject({ name: name.optional(), status: status.optional() })
  .refine(body => body.name !== undefined || body.status !== undefined);

export function registerPatchProject(app: Api, use: UseSession) {
  app.patch('/projects/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    const changes = await body(c, projectUpdate);
    await use(c, (q, commit) => {
      const { sql, params } = q.predicate('update', 'Project');
      const current = getAuthorizedProject(q, id, sql, params);

      q.check('update', 'Project', current, 'Current record');
      q.check('update', 'Project', { ...current, ...changes }, 'Proposed record');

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

      const updatedRecords = q.run(`UPDATE projects SET ${assignments.join(', ')} WHERE id = ? AND (${sql})`, [...values, id, ...params])
      if (updatedRecords === 0) throw forbidden();
      commit();
    });
    return c.json({ id });
  });
}
