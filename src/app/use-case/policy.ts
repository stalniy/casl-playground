import { subject, type MongoAbility } from '@casl/ability';
import { compileUseCaseAbility } from '../../auth/edited-ability';
import type { Identity, RelationshipMode } from '../domain';
import { useCaseIdentities, type CrudAction, type Model, type RecordData } from './types';

export interface PolicyRule {
  action: string | string[];
  subject: string | string[];
  inverted?: boolean;
  conditions?: Record<string, unknown>;
  reason?: string;
}

function ruleLine(rule: PolicyRule, indent: string) {
  const args = [rule.action, rule.subject, ...(rule.conditions ? [rule.conditions] : [])];
  const call = rule.inverted ? 'cannot' : 'can';
  const reason = rule.reason === undefined ? '' : `.because(${JSON.stringify(rule.reason)})`;
  return `${indent}${call}(${args.map(arg => JSON.stringify(arg)).join(', ')})${reason};`;
}

export function codeForRules(perIdentity: Record<string, PolicyRule[]>, shared: PolicyRule[] = []) {
  const lines = [
    'export function rulesFor(user: User) {',
    '  const { can, cannot, build } = new AbilityBuilder(createMongoAbility);',
  ];
  if (shared.length) lines.push('', ...shared.map(rule => ruleLine(rule, '  ')));
  for (const [identity, rules] of Object.entries(perIdentity)) {
    if (!rules.length) continue;
    lines.push('', `  if (user.id === ${JSON.stringify(identity)}) {`);
    lines.push(...rules.map(rule => ruleLine(rule, '    ')), '  }');
  }
  lines.push('', '  return build();', '}');
  return lines.join('\n');
}

export function defaultPolicy(models: Model[]) {
  const read = models.map(model => ({ action: 'read' as const, subject: model.name }));
  const write = models.flatMap(model => {
    const action = model.operations.filter(action => action !== 'read');
    return action.length ? [{ action, subject: model.name }] : [];
  });
  return codeForRules({ alice: write }, read);
}

export function abilityFor(source: string, identity: string | Identity, users: readonly Identity[] = useCaseIdentities,
  mode: RelationshipMode = 'denormalized') {
  const user = typeof identity === 'string' ? users.find(user => user.id === identity) : identity;
  if (!user) throw new Error(`Unknown simulated identity ${typeof identity === 'string' ? identity : identity.id}.`);
  return compileUseCaseAbility(source)(user, mode);
}

export function can(ability: MongoAbility, action: CrudAction, model: Model, value?: RecordData) {
  return ability.can(action, value ? subject(model.name, { ...value }) : model.name);
}
