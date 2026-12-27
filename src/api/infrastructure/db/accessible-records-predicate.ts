import type { AnyAbility } from "@casl/ability";
import type { Action, ResourceType, ScenarioId } from "../../../app/domain";
import type { ExecutionTrace, PredicateTrace } from "../../application/trace";
import { EntitySchema } from "../../domain/entity-schema";
import { accessibleBy } from "./accessibleBy";

export class AccessibleRecordsPredicate {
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

  ofType(type: ResourceType, options: { field?: string; defaultFieldOnly?: boolean } = {}) {
    return (alias: string, offset = 0) => {
      const { sql, params, rules } = accessibleBy(
        this.#ability,
        this.#scenarioId,
        this.#action,
        type,
        this.#entitySchema,
        { alias, offset, ...options },
      );
      const filter: PredicateTrace = {
        stage: "sql-filter",
        scenario: this.#scenarioId,
        action: this.#action,
        subject: type,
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
