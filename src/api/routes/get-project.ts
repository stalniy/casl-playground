import type { Api } from '../context';
import type { UseSession } from '../session';
import { identifier, validate } from '../validation';

export function registerGetProject(app: Api, use: UseSession) {
  app.get('/projects/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    return c.json(await use(c, ({ ability, projects }) => projects.get(ability, id)));
  });
}
