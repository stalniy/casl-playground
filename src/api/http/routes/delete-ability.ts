import type { UseSession } from "../session";
import type { Api } from "../context";
import { success } from "../../domain/result";
import { errorResponse } from "../error-response";

export function registerDeleteAbility(app: Api, use: UseSession) {
  app.delete("/ability", async (c) => {
    const result = await use(c, async ({ policy }) => {
      await policy.clear(c.get("scenario").id);
      return success(undefined);
    });
    return result.ok ? c.body(null, 204) : errorResponse(c, result.error);
  });
}
