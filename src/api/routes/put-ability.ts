import { z } from "zod";
import { maxAbilitySourceLength } from "../../auth/compile-ability-source";
import { body } from "../validation";
import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerPutAbility(app: Api, use: UseSession) {
  app.put("/ability", async (c) => {
    const { source } = await body(
      c,
      z.strictObject({ source: z.string().max(maxAbilitySourceLength) }),
    );
    const scenario = c.get("scenario");
    return c.json(await use(c, ({ policy }) => policy.save(scenario.id, source)));
  });
}
