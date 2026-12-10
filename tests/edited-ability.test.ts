import { expect, it } from 'vitest';
import { compileUseCaseAbility, renamePolicyIdentityComparisons } from '../src/auth/edited-ability';
import { seed } from '../src/scenarios/seed';

it.each([
  "globalThis.alert('unexpected');",
  "while (true) { can('read', 'Project'); }",
  "if (false) { fetch('/'); }",
  "const x = user['constructor'];",
])('rejects statements and expressions outside the editing subset (%s)', code => {
  const draft = `export function rulesFor(user: User) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    ${code}
    return build();
  }`;
  expect(() => compileUseCaseAbility(draft)).toThrow(/Unsupported/);
});

it('erases TypeScript syntax while interpreting the same policy rules', () => {
  const [user] = seed.identities;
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
  const [user] = seed.identities;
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
