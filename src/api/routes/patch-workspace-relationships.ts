import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { UseSession } from '../session';
import type { Api } from '../context';
import { body, identifier, validate } from '../validation';

const relationship = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('workspaceMember'), userId: identifier, enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('projectAdmin'), projectId: identifier, userId: identifier, enabled: z.boolean() }),
]);

export function registerPatchWorkspaceRelationships(app: Api, use: UseSession) {
  app.patch('/workspaces/:id/relationships', async c => {
    const id = validate(identifier, c.req.param('id'));
    const change = await body(c, relationship);
    if (!c.get('scenario').relationships) throw new HTTPException(404, { message: 'ReBAC enables relationship editing.' });
    return c.json(await use(c, ({ ability, workspaces }) => workspaces.updateRelationship(ability, id, change)));
  });
}
