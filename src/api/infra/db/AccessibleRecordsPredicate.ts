import type { AnyAbility } from "@casl/ability";
import type { Action, ScenarioId } from "../../../app/domain";
import type { ExecutionTrace, PredicateTrace } from "../../app/trace";
import type { EntityType } from "../../domain/EntitySchema";
import { accessibleBy } from "./accessibleBy";

export class AccessibleRecordsPredicate {
  readonly #ability: AnyAbility;
  readonly #action: Action;
  readonly #scenarioId: ScenarioId;
  readonly #trace: ExecutionTrace;

  constructor(
    ability: AnyAbility,
    action: Action,
    scenarioId: ScenarioId,
    trace: ExecutionTrace,
  ) {
    this.#ability = ability;
    this.#action = action;
    this.#scenarioId = scenarioId;
    this.#trace = trace;
  }

  ofType(entityType: EntityType, options: { field?: string; nonRestrictedFields?: boolean } = {}) {
    return (alias: string, offset = 0) => {
      const { sql, params, rules } = accessibleBy(
        this.#ability,
        this.#scenarioId,
        this.#action,
        entityType,
        { alias, offset, ...options },
      );
      const filter: PredicateTrace = {
        stage: "sql-filter",
        scenario: this.#scenarioId,
        action: this.#action,
        subject: entityType.metadata.name,
        predicate: sql,
        params,
        relevantRules: rules.map(rule => rule.origin),
      };
      this.#trace.authorization.push(filter);
      this.#trace.steps.push({ kind: "predicate", filter });
      return { sql, params };
    };
  }
}
