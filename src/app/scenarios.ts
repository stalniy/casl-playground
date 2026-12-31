import type { Scenario, ScenarioId } from "./domain.ts";

export const scenarios: Scenario[] = [
  {
    id: "claims",
    label: "Claims",
    description: "Feature access is expressed as capabilities such as read:project and manage:workspace.",
    abilitySource: `import { AbilityBuilder, Ability } from "@casl/ability";
import type { AppAbility, User } from "./schema.ts";

export function defineAbility(user: User): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(Ability);

  can("read:project");
  can("read:user");

  if (user.id === "alice" || user.id === "noah") {
    can("update:project");
    can("manage:workspace");
    can("create:user");
    can("update:user");
  }

  return build();
}`,
  },
  {
    id: "actions",
    label: "Actions / Subjects",
    description: "Actions and subject types give the UI, API, and database a shared vocabulary.",
    abilitySource: `import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import type { AppAbility, User } from "./schema.ts";

export function defineAbility(user: User): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

  can("read", "Project");
  can("read", "User");

  if (user.id === "alice" || user.id === "noah") {
    can("update", "Project");
    can("manage", ["User", "Workspace"]);
  }

  return build();
}`,
  },
  {
    id: "rbac",
    label: "RBAC",
    description: "Roles map to CASL rules. A projectAdmin can update projects across both tenants.",
    abilitySource: `import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import type { AppAbility, User } from "./schema.ts";

export function defineAbility(user: User): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

  can("read", "Project");
  can("read", "User");

  if (user.role === "projectAdmin") can("update", "Project");
  if (user.role === "workspaceAdmin") can("manage", ["Workspace", "Project", "User"]);

  return build();
}`,
  },
  {
    id: "abac",
    label: "ABAC",
    description: "The same role grants access to different records. Switch between Alice and Noah to see tenant isolation in action.",
    abilitySource: `import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import type { AppAbility, User } from "./schema.ts";

export function defineAbility(user: User): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

  can("read", "Project", { tenantId: user.tenantId });
  can("read", "User", { tenantId: user.tenantId });

  if (user.role === "projectAdmin") {
    can("update", "Project", { tenantId: user.tenantId });
  }
  if (user.role === "workspaceAdmin") {
    can("manage", ["Workspace", "Project", "User"], { tenantId: user.tenantId });
  }

  return build();
}`,
  },
  {
    id: "rebac",
    label: "ReBAC",
    description: "Project admins can edit their projects within their tenant. Use Eli to change project membership, then switch identities to test access.",
    abilitySource: `import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import type { AppAbility, User } from "./schema.ts";

export function defineAbility(user: User): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

  can("read", "Project", { tenantId: user.tenantId });
  can("read", "User", { tenantId: user.tenantId });
  if (user.role === "workspaceAdmin") {
    can("manage", ["Workspace", "Project", "User"], { tenantId: user.tenantId });
  }

  can("update", "Project", {
    tenantId: user.tenantId,
    members: {
      $elemMatch: { userId: user.id, role: "projectAdmin" },
    },
  });
  return build();
}`,
  },
];

export function findScenario(id: string) {
  return scenarios.find(scenario => scenario.id === id);
}

export function getDefaultAbilitySource(id: ScenarioId): string {
  const scenario = findScenario(id);
  if (!scenario) throw new Error(`Unknown scenario "${id}".`);

  return scenario.abilitySource;
}
