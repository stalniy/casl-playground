import type { Scenario } from "./app/domain";
import { definitions } from "./auth/abilities";

export const scenarios: Scenario[] = [
  {
    id: "claims",
    label: "Claims",
    ability: definitions.claims,
    description: "Feature access is expressed as capabilities such as read:project and manage:workspace.",
  },
  {
    id: "actions",
    label: "Actions / Subjects",
    ability: definitions.actions,
    description: "Actions and subject types give the UI, API, and database a shared vocabulary.",
  },
  {
    id: "rbac",
    label: "RBAC",
    ability: definitions.rbac,
    description: "Roles map to CASL rules. A projectAdmin can update projects across both tenants.",
  },
  {
    id: "abac",
    label: "ABAC",
    ability: definitions.abac,
    description: "The same role grants access to different records. Switch between Alice and Noah to see tenant isolation in action.",
  },
  {
    id: "rebac",
    label: "ReBAC",
    ability: definitions.rebac,
    relationships: true,
    description: "Project admins can edit their projects within their tenant. Use Eli to change project membership, then switch identities to test access.",
  },
];

export function findScenario(id: string) {
  return scenarios.find(scenario => scenario.id === id);
}
