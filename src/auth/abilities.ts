import { AbilityBuilder, createMongoAbility, Ability, type AnyAbility } from '@casl/ability';
import type { Identity, RelationshipMode, ScenarioId } from '../app/domain';

export const definitions: Record<ScenarioId, (user: Identity, mode: RelationshipMode) => AnyAbility> = {
  claims(user) {
    const { can, build } = new AbilityBuilder<Ability<string>>(Ability);

    can('read:project');
    if (user.id === 'alice' || user.id === 'noah') {
      can('update:project');
      can('manage:workspace');
    }

    return build();
  },
  actions(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);

    can('read', 'Project');
    if (user.id === 'alice' || user.id === 'noah') {
      can('update', 'Project');
      can('manage', 'Workspace');
    }

    return build();
  },
  rbac(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);

    can('read', 'Project');
    if (user.role === 'projectAdmin') can('update', 'Project');
    if (user.role === 'workspaceAdmin') can('manage', ['Workspace', 'Project']);

    return build();
  },
  abac(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);

    can('read', 'Project', { tenantId: user.tenantId });
    if (user.role === 'projectAdmin') {
      can('update', 'Project', { tenantId: user.tenantId });
    }
    if (user.role === 'workspaceAdmin') {
      can('manage', ['Workspace', 'Project'], { tenantId: user.tenantId });
    }

    return build();
  },
  rebac(user, mode) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    const tenant = { tenantId: user.tenantId };

    can('read', 'Project', { tenantId: user.tenantId });
    if (user.role === 'workspaceAdmin') {
      can('manage', ['Workspace', 'Project'], { tenantId: user.tenantId });
    }

    if (mode === 'denormalized') {
      can('update', 'Project', {
        ...tenant,
        projectAdminIds: { $in: [user.id] },
        workspaceMemberIds: { $in: [user.id] },
      });
    } else {
      can('update', 'Project', {
        ...tenant,
        memberships: {
          // mapped to @ucast/sql `some` interpreter
          $elemMatch: { userId: user.id, role: 'projectAdmin' }
        },
      });
    }
    return build();
  },
};
