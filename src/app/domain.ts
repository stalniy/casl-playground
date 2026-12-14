import type { AnyAbility, RawRuleOf } from "@casl/ability";

export const roles = ["viewer", "projectAdmin", "workspaceAdmin"] as const;
export type ResourceType = string;
export type Action = "read" | "create" | "update" | "delete" | "manage";
export type ScenarioId = "claims" | "actions" | "rbac" | "abac" | "rebac";

export interface Scenario {
  id: ScenarioId;
  label: string;
  description: string;
  seed: Seed;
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

export interface Workspace {
  id: string;
  name: string;
  tenantId: string;
}

export interface Membership {
  userId: string;
  tenantId: string;
  role: "projectAdmin";
}

export interface Project extends Workspace {
  workspaceId: string;
  status: "active" | "planning" | "archived";
  memberships: Membership[];
}

export interface Seed {
  identities: Identity[];
  workspaces: Workspace[];
  workspaceMembers: { workspaceId: string; userId: string; tenantId: string }[];
  projects: Project[];
}
