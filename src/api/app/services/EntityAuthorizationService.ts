import type { AnyAbility, RawRuleOf, RuleOf } from "@casl/ability";
import type { Action, Identity, ResourceType, ScenarioId } from "../../../app/domain.ts";
import { inspectAbility, ruleTarget } from "../../../app/inspectAbility.ts";
import { Entity, EntityType } from "../../domain/EntitySchema.ts";
import { AccessibleRecordsPredicate } from "../../infra/db/AccessibleRecordsPredicate.ts";
import { CreateAppAbility } from "../compileAbilitySource.ts";
import { AbilityCheck, ExecutionTrace } from "../trace.ts";

export class EntityAuthorizationService {
  #ability?: AnyAbility;
  readonly #scenarioId: ScenarioId;
  readonly #trace: ExecutionTrace;
  readonly #createAbility: CreateAppAbility;
  readonly identity: Readonly<Identity>;

  constructor(
    identity: Identity,
    scenarioId: ScenarioId,
    trace: ExecutionTrace,
    createAbility: CreateAppAbility,
  ) {
    this.identity = identity;
    this.#scenarioId = scenarioId;
    this.#trace = trace;
    this.#createAbility = createAbility;
  }

  #getAbility() {
    if (!this.#ability) {
      this.#ability = this.#createAbility(this.identity);

      const forbidCurrentUserDeletionRule = this.#scenarioId === "claims"
        ? { inverted: true, action: "delete:user" }
        : {
            inverted: true,
            action: "delete",
            subject: "User",
            conditions: { id: this.identity.id },
          };
      this.#ability.update(this.#ability.rules.concat(forbidCurrentUserDeletionRule));
    }
    return this.#ability;
  }

  getRules(): RawRuleOf<AnyAbility>[] {
    return this.#getAbility().rules;
  }

  can(action: Action, resource: ResourceType | Entity): boolean {
    const [type, props] = typeof resource === "string"
      ? [resource, undefined]
      : [resource.type.metadata.name, resource.props];
    const result = inspectAbility(this.#getAbility(), this.#scenarioId, action, type, props);
    const decision: AbilityCheck = {
      stage: result.call.attributes ? "object" : "type",
      ...result,
    };
    this.#trace.authorization.push(decision);
    this.#trace.steps.push({ kind: "check", decision });
    return result.allowed;
  }

  accessibleFor(action: Action) {
    const ability = this.#getAbility();
    return new AccessibleRecordsPredicate(ability, action, this.#scenarioId, this.#trace);
  }

  hasRelationalConditions(action: Action, entityType: EntityType): boolean {
    const target = ruleTarget(this.#scenarioId, action, entityType.name);
    return this.#getAbility()
      .rulesFor(target.action, target.type)
      .some(rule => JSON.stringify(rule.conditions)?.includes("\"$elemMatch\":"));
  }

  hasFieldRestrictions(action: Action, entityType: EntityType): boolean {
    if (this.#scenarioId === "claims") return false;

    const target = ruleTarget(this.#scenarioId, action, entityType.name);
    return this.#getAbility()
      .possibleRulesFor(target.action, target.type)
      .some(rule => rule.fields);
  }

  getAffectedFieldsGroupsByAccess(action: Action, entityType: EntityType, paths: string[]) {
    if (this.#scenarioId === "claims") return [];

    const ability = this.#getAbility();
    const target = ruleTarget(this.#scenarioId, action, entityType.name);

    const relevantRules = ability.possibleRulesFor(target.action, target.type);
    const fieldGroups = new Map<string, string[]>();

    for (const field of paths) {
      let hasFieldRestriction = false;
      const fieldRules: RuleOf<AnyAbility>[] = [];

      for (const rule of relevantRules) {
        if (!rule.matchesField(field)) continue;
        if (!hasFieldRestriction && rule.fields) hasFieldRestriction = true;
        fieldRules.push(rule);
      }
      if (!hasFieldRestriction) continue;

      const key = fieldRules.map(r => r.priority).join(",");
      let fields = fieldGroups.get(key);

      if (!fields) {
        fields = [];
        fieldGroups.set(key, fields);
      }

      fields.push(field);
    }

    return Array.from(fieldGroups.values());
  }
}
