import { AbilityBuilder, createMongoAbility, Ability, type AnyAbility } from '@casl/ability';
import type { Identity, ScenarioId } from '../app/domain';

export const definitions: Record<ScenarioId, (user: Identity) => AnyAbility> = {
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
  rebac(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);

    can('read', 'Project', { tenantId: user.tenantId });
    if (user.role === 'workspaceAdmin') {
      can('manage', ['Workspace', 'Project'], { tenantId: user.tenantId });
    }

    can('update', 'Project', {
      tenantId: user.tenantId,
      memberships: {
        // mapped to @ucast/sql `some` interpreter
        $elemMatch: { userId: user.id, role: 'projectAdmin' }
      },
    });
    return build();
  },
};
