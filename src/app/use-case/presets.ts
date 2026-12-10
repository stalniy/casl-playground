import type { ScenarioId } from '../domain';
import { defaultPolicy } from './policy';
import type { Model } from './types';

export const aclTypes = {
  claims: 'Claims',
  actions: 'Actions / Subjects',
  rbac: 'RBAC',
  abac: 'ABAC',
  rebac: 'ReBAC',
} as const satisfies Record<ScenarioId, string>;

export function aclType(value: string | null | undefined): ScenarioId | undefined {
  return value && Object.hasOwn(aclTypes, value) ? value as ScenarioId : undefined;
}

function stringifiedCan(action: string | string[], model: string, conditions?: string) {
  return `can(${JSON.stringify(action)}, ${JSON.stringify(model)}${conditions ? `, ${conditions}` : ''});`;
}

export function rebacRelationshipMode(models: Model[]) {
  const project = models.find(model => model.name === 'Project');
  const membership = models.find(model => model.name === 'ProjectMembership');
  return !!project?.fields.some(field => field.name === 'tenantId') &&
    project.fields.some(field => field.name === 'projectAdminIds') &&
    project.relations.some(relation => relation.name === 'memberships' && relation.target === 'ProjectMembership') &&
    !!membership?.relations.some(relation => relation.name === 'project' && relation.target === 'Project') &&
    models.some(model => model.name === 'Workspace' && model.fields.some(field => field.name === 'tenantId'));
}

// Generate the editable starter policy from a use case's discovered models.
export function presetPolicy(type: ScenarioId, models: Model[]) {
  const marker = `// ACL type: ${type}\n`;
  if (type === 'actions') return marker + defaultPolicy(models);
  const tenantField = (model: Model) => model.fields.find(field =>
    ['tenantId', 'tenant_id'].includes(field.name));
  if (type === 'rebac' && rebacRelationshipMode(models)) {
    return marker + `export function rulesFor(user: User, mode: RelationshipMode) {
  const { can, cannot, build } = new AbilityBuilder(createMongoAbility);
  can("read", "Workspace", { tenantId: user.tenantId });
  can("read", "Project", { tenantId: user.tenantId });
  can("read", "ProjectMembership", { project: { tenantId: user.tenantId } });
  if (user.role === "admin") {
    can("manage", "Workspace", { tenantId: user.tenantId });
    can("manage", "Project", { tenantId: user.tenantId });
  }
  if (mode === "denormalized") {
    can("update", "Project", {
      tenantId: user.tenantId,
      projectAdminIds: { $in: [user.id] }
    });
  } else {
    can("update", "Project", {
      tenantId: user.tenantId,
      memberships: {
        $elemMatch: { userId: user.id, role: "manager" }
      }
    });
  }
  return build();
}`;
  }

  const claims = type === 'claims';
  const lines = [
    marker + 'export function rulesFor(user: User) {',
    `  const { can, cannot, build } = new AbilityBuilder(${claims ? 'Ability' : 'createMongoAbility'});`,
  ];
  const add = (rules: string[], predicate?: string) => {
    if (!rules.length) return;
    lines.push('');
    if (predicate) lines.push(`  if (${predicate}) {`);
    lines.push(...rules.map(rule => (predicate ? '    ' : '  ') + rule));
    if (predicate) lines.push('  }');
  };

  if (claims) {
    const claim = (action: string, model: Model) => `can(${JSON.stringify(`${action}:${model.name}`)});`;
    add(models.map(model => claim('read', model)));
    add(
      models.flatMap(model => model.operations
        .filter(action => action !== 'read')
        .map(action => claim(action, model))),
      'user.id === "eli"'
    );
  } else {
    const condition = (model: Model) => {
      const tenant = type === 'abac' || type === 'rebac' ? tenantField(model) : undefined;
      if ((type === 'abac' || type === 'rebac') && !tenant) return undefined;
      const scope = tenant ? `${JSON.stringify(tenant.name)}: user.tenantId` : '';
      if (type === 'rebac') {
        const link = model.relations.find(relation => relation.target === 'Workspace' && relation.fields.length === 1 &&
          model.fields.some(field => field.name === relation.fields[0] && field.type === 'integer'));
        if (link) return `{ ${scope}, ${JSON.stringify(link.fields[0])}: { $in: workspaceIds } }`;
      }
      return scope ? `{ ${scope} }` : undefined;
    };
    const scopedModels = type === 'abac' || type === 'rebac' ? models.filter(tenantField) : models;

    add(scopedModels.map(model => stringifiedCan('read', model.name, condition(model))));
    const writes = scopedModels.flatMap(model => {
      const actions = model.operations.filter(action => action !== 'read');
      return actions.length ? [stringifiedCan(actions, model.name, condition(model))] : [];
    });
    add(writes, type === 'rbac' ? 'user.role === "manager" || user.role === "admin"' : 'user.id === "alice"');
  }
  lines.push('', '  return build();', '}');
  return lines.join('\n');
}

export function policyAclType(source: string) {
  return aclType(source.match(/^\/\/ ACL type: (\w+)\b/)?.[1]);
}
