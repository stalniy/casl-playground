import { z } from "zod";
import { EvaluationError, maxAbilitySourceLength } from "../../auth/evaluation";
import { body } from "../validation";
import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerPutAbility(app: Api, use: UseSession) {
  app.put("/ability", async (c) => {
    const { source } = await body(
      c,
      z.strictObject({ source: z.string() }),
    );
    if (source.length > maxAbilitySourceLength)
      throw new EvaluationError("invalid_source", "The ability definition exceeds the editor limit.");
    return c.json(await use(c, ({ policy }) => policy.save(source)));
  });
}
