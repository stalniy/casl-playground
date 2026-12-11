import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerListUsers(app: Api, use: UseSession) {
  app.get("/users", async c => c.json(await use(c, ({ users }) => ({ users, tenants: [...new Set(users.map(user => user.tenantId))] }))));
}
