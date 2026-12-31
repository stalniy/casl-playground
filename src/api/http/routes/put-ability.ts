import { z } from "zod";
import { maxAbilitySourceLength } from "../../app/compileAbilitySource.ts";
import { body } from "../validation.ts";
import { errorResponse } from "../responseUtils.ts";
import type { UseSession } from "../bindSession.ts";
import type { Api } from "../context.ts";

export function registerPutAbility(app: Api, use: UseSession) {
  app.put("/ability", async (c) => {
    const input = await body(
      c,
      z.strictObject({ source: z.string().max(maxAbilitySourceLength).nullable() }),
    );
    if (!input.ok) return errorResponse(c, input.error);
    const scenario = c.get("scenario");
    const result = await use(c, ({ policyService }) => {
      return policyService.save(scenario.id, input.value.source);
    });
    if (!result.ok) return errorResponse(c, result.error);

    return result.value.source === null ? c.body(null, 204) : c.json(result.value);
  });
}
