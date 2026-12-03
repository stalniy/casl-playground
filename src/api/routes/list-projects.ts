import type { UseSession } from '../session';
import type { Api } from '../context';
import { identifier, validate } from '../validation';

export function registerListProjects(app: Api, use: UseSession) {
  app.get('/projects', async c => c.json(await use(c, ({ ability, projects }) => {
    const workspaceId = validate(identifier.optional(), c.req.query('workspaceId'));
    return projects.list(ability, workspaceId);
  })));
}
