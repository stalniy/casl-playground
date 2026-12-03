import type { UserDirectory } from '../../app/domain';
import type { UseSession } from '../authorization';
import type { Api } from '../context';

export function registerListUsers(app: Api, use: UseSession) {
  app.get('/users', async c => c.json(await use(c, (q): UserDirectory => ({
    users: q.listUsers(),
    tenants: q.findAll<{ id: string }>('SELECT id FROM tenants ORDER BY id').map(tenant => tenant.id),
  }))));
}
