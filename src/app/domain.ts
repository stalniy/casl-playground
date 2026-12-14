import type { AnyAbility, RawRuleOf } from "@casl/ability";

export type ResourceType = string;
export type Action = "read" | "create" | "update" | "delete" | "manage";
export type ScenarioId = "claims" | "actions" | "rbac" | "abac" | "rebac";

export interface Scenario {
  id: ScenarioId;
  label: string;
  description: string;
  ability: (user: Identity) => AnyAbility;
  relationships?: true;
}

export interface Identity {
  id: string;
  name: string;
  role: string;
  tenantId: string;
}

export interface UserDirectory {
  users: Identity[];
  tenants: string[];
}

export interface AbilityDefinition {
  source: string | null;
  rules: RawRuleOf<AnyAbility>[];
}
