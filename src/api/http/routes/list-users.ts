import type { UseSession } from "../session";
import type { Api } from "../context";
import { success } from "../../domain/result";
import { respondWithResult } from "../respond-with-result";

export function registerListUsers(app: Api, use: UseSession) {
  app.get("/users", respondWithResult(c => use(c, async ({ usersRepo: users }) => {
    const list = await users.list();
    return success({
      users: list,
      tenants: [...new Set(list.map(user => user.tenantId))],
    });
  })));
}
