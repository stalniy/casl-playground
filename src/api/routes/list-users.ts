import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerListUsers(app: Api, use: UseSession) {
  app.get("/users", async c => c.json(await use(c, async ({ users }) => {
    const list = await users.list();
    return {
      users: list,
      tenants: [...new Set(list.map(user => user.tenantId))],
    };
  })));
}
