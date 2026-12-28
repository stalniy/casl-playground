import { z } from "zod";
import { maxAbilitySourceLength } from "../../application/compileAbilitySource";
import { body } from "../validation";
import { respondWithResult } from "../respond-with-result";
import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerPutAbility(app: Api, use: UseSession) {
  app.put("/ability", respondWithResult(async (c) => {
    const input = await body(
      c,
      z.strictObject({ source: z.string().max(maxAbilitySourceLength) }),
    );
    if (!input.ok) return input;
    const scenario = c.get("scenario");
    return use(c, ({ policy }) => policy.save(scenario.id, input.value.source));
  }));
}
