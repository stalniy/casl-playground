import { z } from 'zod';
import { roles } from '../../app/domain';
import type { UseSession } from '../session';
import type { Api } from '../context';
import { body, identifier, name } from '../validation';

const userInput = z.strictObject({ name, role: z.enum(roles), tenantId: identifier });

export function registerPostUser(app: Api, use: UseSession) {
  app.post('/users', async c => {
    const data = await body(c, userInput);
    const user = await use(c, ({ users, policy }) => users.create(data, policy.source));
    return c.json(user, 201);
  });
}
