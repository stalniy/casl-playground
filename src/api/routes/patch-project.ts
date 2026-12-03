import { z } from 'zod';
import type { UseSession } from '../session';
import type { Api } from '../context';
import { body, identifier, name, validate } from '../validation';

const status = z.enum(['active', 'planning', 'archived']);
const projectUpdate = z.strictObject({ name: name.optional(), status: status.optional() })
  .refine(body => body.name !== undefined || body.status !== undefined);

export function registerPatchProject(app: Api, use: UseSession) {
  app.patch('/projects/:id', async c => {
    const id = validate(identifier, c.req.param('id'));
    const changes = await body(c, projectUpdate);
    return c.json(await use(c, ({ ability, projects }) => projects.update(ability, id, changes)));
  });
}
