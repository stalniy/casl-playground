import type { AnyAbility } from "@casl/ability";
import type { Action, ResourceType, ScenarioId } from "../../app/domain";
import { inspectAbility } from "../../app/inspectAbility";
import { AccessibleRecordsPredicate } from "../infrastructure/db/accessible-records-predicate";
import type { AbilityCheck, ExecutionTrace } from "./trace";
import { EntitySchema } from "../domain/EntitySchema";

export function traceAuthorization(
  scenario: ScenarioId,
  trace: ExecutionTrace,
  entitySchema: EntitySchema,
) {
  return {
    scenario,
    check(
      ability: AnyAbility,
      action: Action,
      type: ResourceType,
      resource?: object,
      traceResource?: Record<string, unknown>,
      purpose?: AbilityCheck["purpose"],
    ) {
      const result = inspectAbility(ability, scenario, action, type, resource);
      const decision: AbilityCheck = {
        stage: result.call.attributes ? "object" : "type",
        ...result,
      };
      if (traceResource) decision.call = { ...result.call, attributes: traceResource };
      if (purpose) decision.purpose = purpose;
      trace.authorization.push(decision);
      trace.steps.push({ kind: "check", decision });
      return result.allowed;
    },
    accessibleBy(ability: AnyAbility, action: Action) {
      return new AccessibleRecordsPredicate(ability, action, scenario, entitySchema, trace);
    },
  };
}
