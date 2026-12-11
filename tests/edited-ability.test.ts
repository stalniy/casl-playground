import { subject } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { abilitySource } from "../src/components/playground/source";
import { compileEditedAbility } from "../src/auth/edited-ability";
import { scenarios } from "../src/scenarios";

describe.each(scenarios.map(scenario => [scenario.id, scenario] as const))("%s editor starter", (_id, scenario) => {
  it("produces the same CASL rules as the original source for every identity", () => {
    const edited = compileEditedAbility(abilitySource(scenario.id), scenario.id);
    for (const user of scenario.seed.identities) {
      expect(edited(user).rules).toEqual(scenario.ability(user).rules);
    }
  });
});

it("applies edits to the exported Claims starter with a typed builder", () => {
  const claims = scenarios.find(scenario => scenario.id === "claims")!;
  const alice = claims.seed.identities.find(user => user.id === "alice")!;
  const draft = abilitySource("claims")
    .replace("{ can, build }", "{ can, cannot, build }")
    .replace("  return build();", "  cannot('update:project');\n  return build();");

  const ability = compileEditedAbility(draft, "claims")(alice);
  expect(ability.can("read:project", "all")).toBe(true);
  expect(ability.can("update:project", "all")).toBe(false);
});

it("accepts the CASL package import in editable policy source", () => {
  const source = abilitySource("abac");
  const abac = scenarios.find(scenario => scenario.id === "abac")!;
  expect(source).toContain("from '@casl/ability'");
  expect(compileEditedAbility(source, "abac")(abac.seed.identities[0]).rules)
    .toEqual(abac.ability(abac.seed.identities[0]).rules);
  expect(() => compileEditedAbility(source.replace("@casl/ability", "other-package"), "abac"))
    .toThrow(/Only named/);
});

it("evaluates bundled UCAST imports and aliases together with CASL", () => {
  const source = `import { createMongoAbility } from '@casl/ability';
    import { FieldCondition } from '@ucast/core';
    import { interpret as matches } from '@ucast/js';
    import { MongoQueryParser, allParsingInstructions } from '@ucast/mongo';
    import { guard } from '@ucast/mongo2js';
    export function rulesFor(user: User) {
      const query = { tenantId: user.tenantId };
      const condition = new MongoQueryParser(allParsingInstructions).parse(query);
      if (!(condition instanceof FieldCondition) || !matches(condition, user) || !guard(query)(user))
        throw new Error('UCAST imports failed');
      return createMongoAbility([{ action: 'read', subject: 'Project', conditions: query }]);
    }`;
  const user = scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0];
  const ability = compileEditedAbility(source, "abac")(user);
  expect(ability.can("read", subject("Project", { tenantId: user.tenantId }))).toBe(true);
  expect(ability.can("read", subject("Project", { tenantId: "other" }))).toBe(false);
});

it.each([
  "import { guard } from 'other-package';",
  "import { guard } from '@ucast/sql';",
  "import { guard } from '@ucast/mongo2js/dist/esm/index.mjs';",
  "import { guard } from './local';",
  "import { guard } from 'https://example.com/module.js';",
  "import { guard } from 'toString';",
  "import guard from '@ucast/mongo2js';",
  "import * as mongo from '@ucast/mongo';",
  "import '@ucast/js';",
])("rejects imports outside the named package allowlist (%s)", (declaration) => {
  expect(() => compileEditedAbility(`${declaration}\nexport function rulesFor() {}`, "abac"))
    .toThrow(/Only named imports/);
});

it.each(["@casl/ability", "@ucast/core", "@ucast/js", "@ucast/mongo", "@ucast/mongo2js"])(
  "rejects missing exports and runtime imports from %s",
  (name) => {
    expect(() => compileEditedAbility(`import { missing } from '${name}';\nexport function rulesFor() {}`, "abac"))
      .toThrow(`Unknown export from ${name}: missing.`);
    expect(() => compileEditedAbility(`export function rulesFor() { return import('${name}'); }`, "abac"))
      .toThrow(/Runtime imports are unsupported/);
  },
);

it("erases AppAbility definitions and annotations before evaluating rules", () => {
  const abac = scenarios.find(scenario => scenario.id === "abac")!;
  const draft = abilitySource("abac")
    .replace("import { Ability, AbilityBuilder, createMongoAbility } from '@casl/ability';", "import { Ability, AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability';\n"
    + "interface ProjectScope { tenantId: string }\n"
    + "type AppAbility = MongoAbility<['read' | 'update' | 'manage', 'Project' | 'Workspace']>;")
    .replace("function rulesFor(user: User)", "function rulesFor(user: User): AppAbility")
    .replace("new AbilityBuilder(createMongoAbility)", "new AbilityBuilder<AppAbility>(createMongoAbility)")
    .replace("{ tenantId: user.tenantId }", "{ tenantId: user.tenantId } as const");

  const edited = compileEditedAbility(draft, "abac");
  for (const user of abac.seed.identities) {
    expect(edited(user).rules).toEqual(abac.ability(user).rules);
  }
});

it.each([
  abilitySource("abac"),
  abilitySource("abac").replace("export function rulesFor", "function abac"),
  abilitySource("abac").replace("user: User", "user"),
  abilitySource("abac").replace(/^import[^\n]+\n\n/, ""),
  "",
  "export function rulesFor( {",
])("preserves saved source verbatim (%s)", (source) => {
  expect(abilitySource("abac", source)).toBe(source);
});

it.each([
  "function abac(user) { return createMongoAbility([]); }",
  "export function abac(user) { return createMongoAbility([]); }",
  "function rulesFor(user) { return createMongoAbility([]); }",
  "export const rulesFor = (user) => createMongoAbility([]);",
  "function rulesFor(user) { return createMongoAbility([]); } export { rulesFor };",
  "export default function rulesFor(user) { return createMongoAbility([]); }",
  "export function* rulesFor(user) { return createMongoAbility([]); }",
])("reports unsupported entry point declarations as invalid source (%s)", (declaration) => {
  const source = `import { createMongoAbility } from '@casl/ability';\n${declaration}`;
  expect(() => compileEditedAbility(source, "abac")(scenarios[0].seed.identities[0]))
    .toThrow(expect.objectContaining({ code: "invalid_source" }));
});

it.each(["Ability", "AbilityBuilder", "createMongoAbility"])("does not supply implicit %s bindings", (name) => {
  const source = `export function rulesFor(user) { return new ${name}([]); }`;
  expect(() => compileEditedAbility(source, "abac")(scenarios[0].seed.identities[0]))
    .toThrow(expect.objectContaining({ code: "invalid_source", message: expect.stringContaining(`${name} is not defined`) }));
});

it("accepts general synchronous JavaScript, helpers, loops, aliases and copied inputs", () => {
  const scenario = scenarios.find(s => s.id === "abac")!;
  const user = scenario.seed.identities[0];
  const original = { ...user };
  const source = `import { AbilityBuilder as Builder, createMongoAbility as factory } from '@casl/ability';
    const actions = () => ['read', 'update'];
    export function rulesFor(user: User) {
      user.name = 'changed';
      const builder = new Builder(factory);
      for (const action of actions()) builder.can(action, 'Project');
      return builder.build();
    }`;
  expect(compileEditedAbility(source, "abac")(user).can("update", "Project")).toBe(true);
  expect(user).toEqual(original);
});

it.each([
  "export async function rulesFor() { return {}; }",
  "export function rulesFor() { return Promise.resolve({}); }",
  "export function rulesFor() { return []; }",
  "export function rulesFor() {}",
  "export { Ability } from '@casl/ability';",
  "export function rulesFor( {",
])("rejects malformed or asynchronous entry points (%s)", (source) => {
  expect(() => compileEditedAbility(source, "abac")(scenarios[0].seed.identities[0])).toThrow();
});

it("accepts an empty ability and drops custom matcher options", () => {
  const source = `import { createMongoAbility } from '@casl/ability';
    export function rulesFor() { return createMongoAbility([], { conditionsMatcher: () => () => true }); }`;
  expect(compileEditedAbility(source, "abac")(scenarios[0].seed.identities[0]).rules).toEqual([]);
});

it("accepts import aliases that shadow harness names", () => {
  const user = scenarios[0].seed.identities[0];
  const alias = `import { createMongoAbility as bundled } from '@casl/ability';
    export function rulesFor() { return bundled([]); }`;
  expect(compileEditedAbility(alias, "abac")(user).rules).toEqual([]);
});

it("drops non-default matchers when reconstructing an ability", () => {
  const source = `import { createMongoAbility } from '@casl/ability';
    export function rulesFor() {
      return createMongoAbility([{action: 'read', subject: 'Project', conditions: {tenantId:'other'}}], {
        conditionsMatcher: () => () => true
      });
    }`;
  const ability = compileEditedAbility(source, "abac")(scenarios[0].seed.identities[0]);
  expect(ability.can("read", subject("Project", { tenantId: "tenant-1" }))).toBe(false);
});
