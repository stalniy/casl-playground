import { Ability, type AnyAbility } from "@casl/ability";
import type { AbilityDefinition } from "../../../app/domain";
import { defaultAbilitySource } from "../../application/defaultAbilitySource";
import { success } from "../../domain/result";
import type { Api } from "../context";
import type { UseAuthorizedSession } from "../session";
import { respondWithResult } from "../respond-with-result";

export function registerGetAbility(app: Api, use: UseAuthorizedSession) {
  app.get("/ability", respondWithResult(c => use(c, (di) => {
    const id = c.get("scenario").id;
    const source = di.policy.sourceFor(id);
    let rulesEvaluationError: string | undefined;
    let ability: AnyAbility | undefined;
    try {
      ability = di.ability;
    }
    catch (error) {
      ability = new Ability();
      rulesEvaluationError = error instanceof Error ? error.message : String(error);
    }
    return success<AbilityDefinition>({
      source: source ?? defaultAbilitySource(id),
      edited: source !== null,
      rules: ability.rules,
      rulesEvaluationError,
    });
  })));
}
