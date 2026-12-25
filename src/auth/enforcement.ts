import { type RawRuleOf, subject, type AnyAbility } from "@casl/ability";
import type { Action, ResourceType, ScenarioId } from "../app/domain";

export function ruleTarget(scenario: ScenarioId, action: Action, type: ResourceType) {
  if (scenario !== "claims") return { action, type };
  const resource = type.toLowerCase();
  const claim = type === "Workspace" ? "manage" : action;
  return { action: `${claim}:${resource}`, type: "all" };
}

export function inspectAbility(
  ability: AnyAbility,
  scenario: ScenarioId,
  action: Action,
  type: ResourceType,
  record?: object,
  field?: string,
): AbilityDecision {
  const target = ruleTarget(scenario, action, type);
  const attributes = record && scenario !== "claims" ? { ...record } : undefined;
  const object = attributes ? subject(type, { ...attributes }) : target.type;
  const matching = ability.relevantRuleFor(target.action, object, scenario === "claims" ? undefined : field);
  return {
    action,
    subject: type,
    resourceId: "id" in (record ?? {}) ? (record as { id?: unknown }).id : undefined,
    call: { ...target, attributes },
    allowed: !!matching && !matching.inverted,
    matchingRule: matching?.origin,
    relevantRules: ability.rulesFor(target.action, target.type).map(rule => rule.origin),
  };
}

export type AbilityDecision = {
  action: Action;
  subject: string;
  resourceId: unknown;
  call: {
    attributes: Record<string, unknown> | undefined;
    action: string;
    type: string;
  };
  allowed: boolean;
  matchingRule: RawRuleOf<AnyAbility> | undefined;
  relevantRules: RawRuleOf<AnyAbility>[];
};
