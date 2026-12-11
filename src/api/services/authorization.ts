import type { AnyAbility } from "@casl/ability";
import type { Action, ResourceType, ScenarioId } from "../../app/domain";
import type { DataModel } from "../db/model";
import { inspectAbility, ruleTarget } from "../../auth/enforcement";
import { accessibleBy } from "../db/predicate";
import type { AbilityCheck, ExecutionTrace, PredicateTrace } from "../trace";

export function traceAuthorization(scenario: ScenarioId, trace: ExecutionTrace, model: DataModel) {
  function check(
    ability: AnyAbility,
    action: Action,
    type: ResourceType,
    resource?: object,
    resourceState?: AbilityCheck["resourceState"],
    traceResource?: object,
    purpose?: AbilityCheck["purpose"],
  ) {
    const result = inspectAbility(ability, scenario, action, type, resource);
    const decision: AbilityCheck = { stage: result.call.attributes ? "object" : "type", ...result, ...(traceResource ? { call: { ...result.call, attributes: traceResource } } : {}), resourceState, ...(purpose ? { purpose } : {}) };
    trace.authorization.push(decision);
    trace.steps.push({ kind: "check", decision });
    return result.allowed;
  }

  return {
    check,
    predicate(ability: AnyAbility, action: Action, type: ResourceType) {
      check(ability, action, type);
      const { sql, params } = accessibleBy(ability, scenario, action, type, model);
      const target = ruleTarget(scenario, action, type);
      const filter: PredicateTrace = {
        stage: "sql-filter",
        scenario,
        action,
        subject: type,
        predicate: sql,
        params,
        relevantRules: ability.rulesFor(target.action, target.type).map(rule => rule.origin),
      };
      trace.authorization.push(filter);
      trace.steps.push({ kind: "predicate", filter });
      return { sql, params };
    },
  };
}

export type Authorization = ReturnType<typeof traceAuthorization>;
