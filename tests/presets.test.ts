import { expect, test } from 'vitest';
import { subject } from '@casl/ability';
import { presetPolicy } from '../src/app/use-case/presets';
import { compileUseCaseAbility } from '../src/auth/edited-ability';
import { seed } from '../src/scenarios/seed';
import type { Model } from '../src/app/use-case/types';

const field = (name: string, type: 'text' | 'integer') => ({
  name, column: name, type, nullable: false, primary: 0, generated: false, defaulted: false,
});
const model = (name: string, fields: Model['fields'], relations: Model['relations'] = []): Model => ({
  name, table: name.toLowerCase(), fields, relations, key: ['id'], operations: ['read', 'update'],
});

test.each(['abac', 'rebac'] as const)('%s presets require tenant scope for every grant', type => {
  const models = [
    model('Workspace', [field('id', 'integer'), field('tenantId', 'text')]),
    model('Project', [field('id', 'integer'), field('tenantId', 'text'), field('workspaceId', 'integer')], [
      { name: 'workspace', target: 'Workspace', fields: ['workspaceId'], targetFields: ['id'] },
    ]),
    model('Note', [field('id', 'integer')]),
  ];
  const source = presetPolicy(type, models);
  const ability = compileUseCaseAbility(source)(seed.identities[0], 'denormalized');

  expect(ability.can('read', subject('Workspace', { id: 1, tenantId: 'tenant-1' }))).toBe(true);
  expect(ability.can('read', subject('Workspace', { id: 2, tenantId: 'tenant-2' }))).toBe(false);
  expect(ability.can('read', subject('Project', { id: 1, tenantId: 'tenant-2', workspaceId: 1 }))).toBe(false);
  expect(ability.can('update', subject('Project', { id: 1, tenantId: 'tenant-2', workspaceId: 1 }))).toBe(false);
  expect(ability.rulesFor('read', 'Note')).toHaveLength(0);
  expect(ability.rulesFor('update', 'Note')).toHaveLength(0);
});
