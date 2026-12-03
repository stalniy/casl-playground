import { z } from 'zod';
import type { UseSession } from '../session';
import { body, identifier, name } from '../validation';
import type { Api } from '../context';

export function registerPostProject(app: Api, use: UseSession) {
  app.post('/projects', async c => {
    const data = await body(c, z.strictObject({ name, workspaceId: identifier }));
    const project = await use(c, ({ ability, user, projects }) => projects.create(ability, user.tenantId, data));
    return c.json(project, 201);
  });
}
