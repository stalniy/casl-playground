import { describe, expect, it } from 'vitest';
import { abilitySource } from '../src/components/source';
import { compileEditedAbility } from '../src/auth/edited-ability';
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
