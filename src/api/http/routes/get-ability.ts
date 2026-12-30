import type { AbilityDefinition } from "../../../app/domain";
import { success } from "../../domain/result";
import type { UseAuthorizedSession } from "../bindSession";
import type { Api } from "../context";
import { respondWithResult } from "../responseUtils";

export function registerGetAbility(app: Api, use: UseAuthorizedSession) {
  app.get("/ability", respondWithResult(c => use(c, ({ effectivePolicy, entityAuthz }) => {
    let rulesEvaluationError: string | undefined;
    let rules: AbilityDefinition["rules"] | undefined;
    try {
      rules = entityAuthz.getRules();
    }
    catch (error) {
      rules = [];
      rulesEvaluationError = error instanceof Error ? error.message : String(error);
    }
    return success<AbilityDefinition>({
      source: effectivePolicy.source,
      isDefault: effectivePolicy.isDefault,
      rules,
      rulesEvaluationError,
    });
  })));
}
