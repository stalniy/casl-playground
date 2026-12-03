import type { Api } from '../context';
import type { UseSession } from '../session';
import { identifier, validate } from '../validation';

export function registerDeleteProject(app: Api, use: UseSession) {
  app.delete('/projects/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    await use(c, ({ ability, projects }) => projects.delete(ability, id));
    return c.body(null, 204);
  });
}
