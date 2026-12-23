import type { AnyAbility } from "@casl/ability";
import type { Action, ResourceType, ScenarioId } from "../../app/domain";
import { inspectAbility, ruleTarget } from "../../auth/enforcement";
import { accessibleBy } from "../db/accessibleBy";
import type { AbilityCheck, ExecutionTrace, PredicateTrace } from "../trace";
import { EntitySchema } from "../domain/entity-schema";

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

class AccessibleRecordsPredicate {
  readonly #ability: AnyAbility;
  readonly #action: Action;
  readonly #scenarioId: ScenarioId;
  readonly #entitySchema: EntitySchema;
  readonly #trace: ExecutionTrace;

  constructor(
    ability: AnyAbility,
    action: Action,
    scenarioId: ScenarioId,
    entitySchema: EntitySchema,
    trace: ExecutionTrace,
  ) {
    this.#ability = ability;
    this.#action = action;
    this.#scenarioId = scenarioId;
    this.#entitySchema = entitySchema;
    this.#trace = trace;
  }

  ofType(type: ResourceType) {
    return (alias: string, offset = 0) => {
      const { sql, params } = accessibleBy(
        this.#ability,
        this.#scenarioId,
        this.#action,
        type,
        this.#entitySchema,
        { alias, offset },
      );
      const target = ruleTarget(this.#scenarioId, this.#action, type);
      const filter: PredicateTrace = {
        stage: "sql-filter",
        scenario: this.#scenarioId,
        action: this.#action,
        subject: type,
        predicate: sql,
        params,
        relevantRules: this.#ability.rulesFor(target.action, target.type).map(rule => rule.origin),
      };
      this.#trace.authorization.push(filter);
      this.#trace.steps.push({ kind: "predicate", filter });
      return { sql, params };
    };
  }
}
