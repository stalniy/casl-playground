import { forbidden, type UseSession } from '../authorization';
import type { Api } from '../context';
import { getAuthorizedWorkspace } from '../resource-queries';
import { body, identifier, validate, workspaceUpdate } from '../validation';

export function registerPatchWorkspace(app: Api, use: UseSession) {
  app.patch('/workspaces/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    const changes = await body(c, workspaceUpdate);
    await use(c, (q, commit) => {
      const { sql, params } = q.predicate('update', 'Workspace');
      const current = getAuthorizedWorkspace(q, id, sql, params);
      q.check('update', 'Workspace', { ...current, ...changes }, 'Proposed record');

      const updatedRecords = q.run(`UPDATE workspaces SET name = ? WHERE id = ? AND (${sql})`, [changes.name, id, ...params]);
      if (!updatedRecords) throw forbidden();

      commit();
    });
    return c.json({ id });
  });
}
