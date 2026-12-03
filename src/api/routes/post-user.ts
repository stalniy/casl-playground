import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { roles } from '../../app/domain';
import { validatePolicyForUsers, type UseSession } from '../authorization';
import type { Api } from '../context';
import { body, identifier, name } from '../validation';

const userInput = z.strictObject({ name, role: z.enum(roles), tenantId: identifier });

export function registerPostUser(app: Api, use: UseSession) {
  app.post('/users', async c => {
    const data = await body(c, userInput);
    const user = await use(c, (q, commit) => {
      const tenants = q.findAll('SELECT id FROM tenants WHERE id = ?', [data.tenantId]);
      if (!tenants.length) {
        throw new HTTPException(400, { message: 'Choose a tenant from this scenario.' });
      }
      const user = { id: crypto.randomUUID(), ...data };
      if (q.source) validatePolicyForUsers(q.source, c.get('scenario').id, [user]);
      q.run('INSERT INTO users (id, name, role, tenantId) VALUES (?, ?, ?, ?)', [user.id, user.name, user.role, user.tenantId]);
      commit();
      return user;
    });
    return c.json(user, 201);
  });
}
