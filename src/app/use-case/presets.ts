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

function call(action: string | string[], model: string, conditions?: string) {
  return `can(${JSON.stringify(action)}, ${JSON.stringify(model)}${conditions ? `, ${conditions}` : ''});`;
}

export function presetPolicy(type: ScenarioId, models: Model[]) {
  const marker = `// ACL type: ${type}\n`;
  if (type === 'actions') return marker + defaultPolicy(models);
  if (type === 'rebac' && models.some(model => model.name === 'ProjectMembership') &&
      models.some(model => model.name === 'Project')) {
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
    can("update", "Project", { tenantId: user.tenantId, projectAdminIds: { $in: [user.id] } });
  } else {
    can("update", "Project", { tenantId: user.tenantId, memberships: { $elemMatch: { userId: user.id, role: "manager" } } });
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
    add(models.flatMap(model => model.operations.filter(action => action !== 'read').map(action => claim(action, model))), 'user.id === "alice"');
  } else {
    const condition = (model: Model) => {
      if (type === 'abac') {
        const tenant = model.fields.find(field => field.type === 'text' && ['tenantId', 'tenant_id'].includes(field.name));
        if (tenant) return `{${JSON.stringify(tenant.name)}: user.tenantId}`;
        const archived = model.fields.find(field => field.name === 'archived' && field.type === 'boolean');
        if (archived) return '{ archived: false }';
      }
      if (type === 'rebac') {
        const link = model.relations.find(relation => relation.fields.length === 1 &&
          model.fields.some(field => field.name === relation.fields[0] && field.type === 'integer'));
        if (link) return `{ ${JSON.stringify(link.fields[0])}: { $in: workspaceIds } }`;
      }
      return undefined;
    };
    if (type === 'rebac' && models.some(model => condition(model))) {
      lines.push('', '  const workspaceIds = user.id === "alice" && [1] || [2];');
    }
    add(models.map(model => call('read', model.name, condition(model))));
    const writes = models.flatMap(model => {
      const actions = model.operations.filter(action => action !== 'read');
      return actions.length ? [call(actions, model.name, condition(model))] : [];
    });
    add(writes, type === 'rbac' ? 'user.role === "manager" || user.role === "admin"' : 'user.id === "alice"');
  }
  lines.push('', '  return build();', '}');
  return lines.join('\n');
}

export function policyAclType(source: string) {
  return aclType(source.match(/^\/\/ ACL type: (\w+)\b/)?.[1]);
}
