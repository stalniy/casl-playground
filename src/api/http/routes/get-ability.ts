import type { UseSession } from "../session";
import type { Api } from "../context";
import { success } from "../../domain/result";
import { respondWithResult } from "./respond-with-result";

export function registerGetAbility(app: Api, use: UseSession) {
  app.get("/ability", respondWithResult(c => use(c, ({ policy, ability }) => success({
    source: policy.sourceFor(c.get("scenario").id),
    rules: ability.rules,
  }))));
}
