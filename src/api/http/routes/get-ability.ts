import type { UseSession } from "../session";
import type { Api } from "../context";
import type { AbilityDefinition } from "../../../app/domain";
import { defaultAbilitySource } from "../../application/defaultAbilitySource";
import { success } from "../../domain/result";
import { respondWithResult } from "./respond-with-result";

export function registerGetAbility(app: Api, use: UseSession) {
  app.get("/ability", respondWithResult(c => use(c, ({ policy, ability }) => {
    const id = c.get("scenario").id;
    const source = policy.sourceFor(id);
    return success<AbilityDefinition>({
      source: source ?? defaultAbilitySource(id),
      edited: source !== null,
      rules: ability.rules,
    });
  })));
}
