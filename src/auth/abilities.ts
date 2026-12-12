import { AbilityBuilder, createMongoAbility, Ability, type AnyAbility } from "@casl/ability";
import type { Identity, ScenarioId } from "../app/domain";

export const definitions: Record<ScenarioId, (user: Identity) => AnyAbility> = {
  claims(user) {
    const { can, build } = new AbilityBuilder<Ability<string>>(Ability);

    can("read:project");
    can("read:user");
    can("read:projectmembership");
    can("read:workspacemembership");

    if (user.id === "alice" || user.id === "noah") {
      can("update:project");
      can("manage:workspace");
      can("create:user");
      can("update:user");
      can("delete:user");
      can("create:projectmembership");
      can("update:projectmembership");
      can("delete:projectmembership");
      can("create:workspacemembership");
      can("update:workspacemembership");
      can("delete:workspacemembership");
    }

    return build();
  },
  actions(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);

    can("read", "Project");
    can("read", ["User", "ProjectMembership", "WorkspaceMembership"]);

    if (user.id === "alice" || user.id === "noah") {
      can("update", "Project");
      can("manage", "Workspace");
      can("manage", ["User", "ProjectMembership", "WorkspaceMembership"]);
    }

    return build();
  },
  rbac(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);

    can("read", "Project");
    can("read", ["User", "ProjectMembership", "WorkspaceMembership"]);

    if (user.role === "projectAdmin") can("update", "Project");
    if (user.role === "workspaceAdmin") can("manage", ["Workspace", "Project", "User", "ProjectMembership", "WorkspaceMembership"]);

    return build();
  },
  abac(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);

    can("read", "Project", { tenantId: user.tenantId });
    can("read", "User", { tenantId: user.tenantId });
    can("read", ["ProjectMembership", "WorkspaceMembership"], { tenantId: user.tenantId });

    if (user.role === "projectAdmin") {
      can("update", "Project", { tenantId: user.tenantId });
    }
    if (user.role === "workspaceAdmin") {
      can("manage", ["Workspace", "Project", "User"], { tenantId: user.tenantId });
      can("manage", ["ProjectMembership", "WorkspaceMembership"], { tenantId: user.tenantId });
    }

    return build();
  },
  rebac(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);

    can("read", "Project", { tenantId: user.tenantId });
    can("read", "User", { tenantId: user.tenantId });
    can("read", ["ProjectMembership", "WorkspaceMembership"], { tenantId: user.tenantId });
    if (user.role === "workspaceAdmin") {
      can("manage", ["Workspace", "Project", "User"], { tenantId: user.tenantId });
      can("manage", ["ProjectMembership", "WorkspaceMembership"], { tenantId: user.tenantId });
    }

    can("update", "Project", {
      tenantId: user.tenantId,
      memberships: {

        $elemMatch: { userId: user.id, role: "projectAdmin" },
      },
    });
    return build();
  },
};
