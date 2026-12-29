import { Ability, type AnyAbility } from "@casl/ability";
import type { AbilityDefinition } from "../../../app/domain";
import { success } from "../../domain/result";
import type { Api } from "../context";
import type { UseAuthorizedSession } from "../session";
import { respondWithResult } from "../responseUtils";

export function registerGetAbility(app: Api, use: UseAuthorizedSession) {
  app.get("/ability", respondWithResult(c => use(c, (di) => {
    const { source, isDefault } = di.effectivePolicy;
    let rulesEvaluationError: string | undefined;
    let ability: AnyAbility | undefined;
    try {
      ability = di.actor.ability;
    }
    catch (error) {
      ability = new Ability();
      rulesEvaluationError = error instanceof Error ? error.message : String(error);
    }
    return success<AbilityDefinition>({
      source,
      isDefault,
      rules: ability.rules,
      rulesEvaluationError,
    });
  })));
}
