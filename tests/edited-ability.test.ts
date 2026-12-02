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

it.each([
  "globalThis.alert('unexpected');",
  "while (true) { can('read', 'Project'); }",
  "if (false) { fetch('/'); }",
  "const x = user['constructor'];",
])('rejects statements and expressions outside the editing subset (%s)', code => {
  const draft = abilitySource('abac').replace('  return build();', `  ${code}\n  return build();`);
  expect(() => compileEditedAbility(draft, 'abac')).toThrow(/Unsupported/);
});
