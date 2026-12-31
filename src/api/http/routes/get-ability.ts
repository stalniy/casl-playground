import type { AbilityDefinition } from "../../../app/domain.ts";
import { success } from "../../domain/result.ts";
import type { UseAuthorizedSession } from "../bindSession.ts";
import type { Api } from "../context.ts";
import { respondWithResult } from "../responseUtils.ts";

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
