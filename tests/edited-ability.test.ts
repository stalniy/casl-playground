import { describe, expect, it } from 'vitest';
import { abilitySource } from '../src/components/source';
import { compileEditedAbility, compileUseCaseAbility, renamePolicyIdentityComparisons } from '../src/auth/edited-ability';
import { scenarios } from '../src/scenarios';

describe.each(scenarios.map(scenario => [scenario.id, scenario] as const))('%s editor starter', (_id, scenario) => {
  it('produces the same CASL rules as the original source for every identity and relationship mode', () => {
    const edited = compileEditedAbility(abilitySource(scenario.id), scenario.id);
    for (const user of scenario.seed.identities) {
      for (const mode of ['denormalized', 'sql'] as const) {
        expect(edited(user, mode).rules).toEqual(scenario.ability(user, mode).rules);
      }
    }
  });
});

it('applies edits to the exported Claims starter with a typed builder', () => {
  const claims = scenarios.find(scenario => scenario.id === 'claims')!;
  const alice = claims.seed.identities.find(user => user.id === 'alice')!;
  const draft = abilitySource('claims')
    .replace('{ can, build }', '{ can, cannot, build }')
    .replace('  return build();', "  cannot('update:project');\n  return build();");

  const ability = compileEditedAbility(draft, 'claims')(alice, 'denormalized');
  expect(ability.can('read:project', 'all')).toBe(true);
  expect(ability.can('update:project', 'all')).toBe(false);
});

it('loads a saved policy with the previous scenario-specific function name', () => {
  const draft = abilitySource('abac').replace('export function rulesFor', 'function abac');
  const abac = scenarios.find(scenario => scenario.id === 'abac')!;
  const [user] = abac.seed.identities;

  expect(compileEditedAbility(draft, 'abac')(user, 'denormalized').rules)
    .toEqual(abac.ability(user, 'denormalized').rules);
});

it.each([
  "globalThis.alert('unexpected');",
  "while (true) { can('read', 'Project'); }",
  "if (false) { fetch('/'); }",
  "const x = user['constructor'];",
])('rejects statements and expressions outside the editing subset (%s)', code => {
  const draft = abilitySource('abac').replace('  return build();', `  ${code}\n  return build();`);
  expect(() => compileEditedAbility(draft, 'abac')).toThrow(/Unsupported/);
});

it('erases TypeScript syntax while interpreting the same policy rules', () => {
  const [user] = scenarios[0].seed.identities;
  const source = `
type UserId = string;
interface Named { id: UserId }
export function rulesFor(user: User): MongoAbility {
  type SubjectName = 'Project';
  const { can, build } = new AbilityBuilder<MongoAbility>(createMongoAbility);
  const id: UserId = (user.id as UserId)!;
  if ((id satisfies string) === 'alice') {
    interface Local { id: string }
    can('read', <SubjectName>'Project', { ownerId: id as string });
  }
  return build() as MongoAbility;
}`;
  expect(compileUseCaseAbility(source)(user).rules).toEqual([
    { action: 'read', subject: 'Project', conditions: { ownerId: user.id } },
  ]);
});

it('keeps type-only imports and declarations from becoming runtime statements', () => {
  const [user] = scenarios[0].seed.identities;
  const source = `
import type { Example } from 'example';
export type Id = string;
export interface Shape { id: Id }
declare const unused: Example;
export function rulesFor(user: User) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  can('read', 'Project');
  return build();
}`;
  expect(compileUseCaseAbility(source)(user).can('read', 'Project')).toBe(true);
});

it('rejects runtime TypeScript features and unsafe expressions inside type assertions', () => {
  const policy = (code: string) => `export function rulesFor(user: User) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    ${code}
    return build();
  }`;
  expect(() => compileUseCaseAbility(policy('enum Role { Admin }'))).toThrow(/Unsupported/);
  expect(() => compileUseCaseAbility(policy("const id = fetch('/') as string;"))).toThrow(/Unsupported/);
});

it('renames legacy user comparisons through type assertions without changing types', () => {
  const source = `type Id = 'editor'; export function rulesFor(user: User) {
    if ((user.id as string) === 'editor') {}
  }`;
  expect(renamePolicyIdentityComparisons(source, new Map([['editor', 'alice']])))
    .toContain("(user.id as string) === \"alice\"");
});
