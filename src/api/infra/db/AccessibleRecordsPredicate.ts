import type { AnyAbility } from "@casl/ability";
import type { Action, ScenarioId } from "../../../app/domain";
import type { ExecutionTrace, PredicateTrace, PredicateUse } from "../../app/trace";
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

  ofType(
    entityType: EntityType,
    options: { fields?: string[]; nonRestrictedFields?: boolean } = {},
  ) {
    const { fields, nonRestrictedFields } = options;
    return (alias: string, offset: number, use: PredicateUse) => {
      const { sql, params, rules } = accessibleBy(
        this.#ability,
        this.#scenarioId,
        this.#action,
        entityType,
        { alias, offset, field: fields?.[0], nonRestrictedFields },
      );
      const filter: PredicateTrace = {
        stage: "sql-filter",
        scenario: this.#scenarioId,
        action: this.#action,
        subject: entityType.metadata.name,
        use,
        ...(fields ? { fields } : {}),
        ...(nonRestrictedFields ? { defaultFieldOnly: true } : {}),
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
