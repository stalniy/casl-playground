import { AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability';
import type { Identity, RelationshipMode, ScenarioId } from '../app/domain';

export const definitions: Record<ScenarioId, (user: Identity, mode: RelationshipMode) => MongoAbility> = {
  claims(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can('read:project', 'all');
    if (user.id === 'alice' || user.id === 'noah') {
      can('update:project', 'all');
      can('manage:workspace', 'all');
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
    if (user.role === 'workspaceAdmin') can('manage', 'Workspace');
    return build();
  },
  abac(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    const tenant = { tenantId: user.tenantId };
    can('read', 'Project', tenant);
    if (user.role === 'projectAdmin') can('update', 'Project', tenant);
    if (user.role === 'workspaceAdmin') can('manage', 'Workspace', tenant);
    return build();
  },
  rebac(user, mode) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    const tenant = { tenantId: user.tenantId };
    can('read', 'Project', tenant);
    if (user.role === 'workspaceAdmin') can('manage', 'Workspace', tenant);

    if (mode === 'denormalized') {
      can('update', 'Project', {
        ...tenant,
        projectAdminIds: { $in: [user.id] },
        workspaceMemberIds: { $in: [user.id] },
      });
    } else {
      can('update', 'Project', {
        ...tenant,
        memberships: { $elemMatch: { userId: user.id, role: 'projectAdmin' } },
      });
    }
    return build();
  },
};
