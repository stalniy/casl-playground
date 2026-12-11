import type { ScenarioId, Seed } from "../app/domain";
import { definitions } from "../auth/abilities";
import { seed } from "./seed";

export interface Scenario {
  id: ScenarioId;
  label: string;
  description: string;
  seed: Seed;
  ability: (typeof definitions)[ScenarioId];
  relationships?: true;
}

export const scenarios: Scenario[] = [
  {
    id: "claims",
    label: "Claims",
    seed,
    ability: definitions.claims,
    description: "Feature access is expressed as capabilities such as read:project and manage:workspace.",
  },
  {
    id: "actions",
    label: "Actions / Subjects",
    seed,
    ability: definitions.actions,
    description: "Actions and subject types give the UI, API, and database a shared vocabulary.",
  },
  {
    id: "rbac",
    label: "RBAC",
    seed,
    ability: definitions.rbac,
    description: "Roles map to CASL rules. A projectAdmin can update projects across both tenants.",
  },
  {
    id: "abac",
    label: "ABAC",
    seed,
    ability: definitions.abac,
    description: "The same role grants access to different records. Switch between Alice and Noah to see tenant isolation in action.",
  },
  {
    id: "rebac",
    label: "ReBAC",
    seed,
    ability: definitions.rebac,
    relationships: true,
    description: "Project admins can edit their projects within their tenant. Use Eli to change project membership, then switch identities to test access.",
  },
];

export function findScenario(id: string) {
  return scenarios.find(scenario => scenario.id === id);
}
