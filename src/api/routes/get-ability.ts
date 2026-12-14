import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerGetAbility(app: Api, use: UseSession) {
  app.get("/ability", async c => c.json(await use(c, ({ policy, ability }) => ({
    source: policy.sourceFor(c.get("scenario").id),
    rules: ability.rules,
  }))));
}
