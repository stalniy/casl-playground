import type { AnyAbility } from "@casl/ability";
import type { Action, ResourceType, ScenarioId } from "../../app/domain";
import { inspectAbility } from "../../app/inspectAbility";
import { AccessibleRecordsPredicate } from "../infra/db/AccessibleRecordsPredicate";
import type { AbilityCheck, ExecutionTrace } from "./trace";
import type { Entity } from "../domain/EntitySchema";

export function traceAuthorization(
  scenario: ScenarioId,
  trace: ExecutionTrace,
  ability: AnyAbility,
) {
  return {
    check(
      action: Action,
      resource: ResourceType | Entity,
      traceResource?: Record<string, unknown>,
      purpose?: AbilityCheck["purpose"],
    ) {
      const [type, props] = typeof resource === "string"
        ? [resource, undefined]
        : [resource.type.metadata.name, resource.props];
      const result = inspectAbility(ability, scenario, action, type, props);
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
    accessibleBy(action: Action) {
      return new AccessibleRecordsPredicate(ability, action, scenario, trace);
    },
  };
}
