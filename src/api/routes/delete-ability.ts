import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerDeleteAbility(app: Api, use: UseSession) {
  app.delete("/ability", async (c) => {
    await use(c, ({ policy }) => policy.clear(c.get("scenario").id));
    return c.body(null, 204);
  });
}
