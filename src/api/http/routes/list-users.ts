import type { UseSession } from "../bindSession.ts";
import type { Api } from "../context.ts";
import { success } from "../../domain/result.ts";
import { respondWithResult } from "../responseUtils.ts";

export function registerListUsers(app: Api, use: UseSession) {
  app.get("/users", respondWithResult(c => use(c, async ({ db }) => {
    const list = await db.getRepository("User").list();

    return success({
      users: list,
      tenants: [...new Set(list.map(user => user.tenantId))],
    });
  })));
}
