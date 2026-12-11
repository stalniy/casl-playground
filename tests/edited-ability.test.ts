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

it("loads a saved policy with the previous scenario-specific function name", () => {
  const draft = abilitySource("abac").replace("export function rulesFor", "function abac");
  const abac = scenarios.find(scenario => scenario.id === "abac")!;
  const [user] = abac.seed.identities;

  expect(compileEditedAbility(draft, "abac")(user).rules)
    .toEqual(abac.ability(user).rules);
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

it("adds the User annotation to legacy saved ability source", () => {
  const legacy = abilitySource("abac").replace("user: User", "user");
  expect(abilitySource("abac", legacy)).toContain("export function rulesFor(user: User)");
  expect(abilitySource("abac", abilitySource("abac"))).toContain("export function rulesFor(user: User)");
});

it("executes helpers, loops, computed properties, and array methods", () => {
  const draft = abilitySource("abac").replace("  return build();", `
    const actions = ['read', 'update'].map(action => action);
    function grant(action: string) { can(action, 'Project', { id: user['id'] }); }
    for (const action of actions) grant(action);
    return build();`);
  const user = scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0];
  expect(compileEditedAbility(draft, "abac")(user).rules.slice(-2)).toEqual([
    { action: "read", subject: "Project", conditions: { id: user.id } },
    { action: "update", subject: "Project", conditions: { id: user.id } },
  ]);
});

it.each([
  "fetch('/probe');",
  "new XMLHttpRequest();",
  "new WebSocket('wss://example.com');",
  "new EventSource('/probe');",
  "sendBeacon('/probe');",
  "navigator.sendBeacon('/probe');",
  "window.fetch('/probe');",
  "document.createElement('img');",
  "location.href = '/probe';",
  "history.pushState({}, '', '/probe');",
  "globalThis.fetch('/probe');",
  "self.fetch('/probe');",
  "new Worker('/probe');",
  "new SharedWorker('/probe');",
  "importScripts('/probe');",
  "new Image();",
  "new RTCPeerConnection();",
  "new WebTransport('https://example.com');",
  "eval('1 + 1');",
  "new Function('return fetch')();",
  "setTimeout(() => {}, 0);",
])("blocks browser APIs during evaluation (%s)", (code) => {
  const draft = abilitySource("abac").replace("  return build();", `  ${code}\n  return build();`);
  const user = scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0];
  expect(() => compileEditedAbility(draft, "abac")(user)).toThrow(/unavailable/);
});

it("blocks browser APIs in module initialization", () => {
  expect(() => compileEditedAbility("fetch('/probe');\n" + abilitySource("abac"), "abac"))
    .toThrow(/unavailable/);
});

it("provides supported package imports with aliases", () => {
  const draft = abilitySource("abac")
    .replace("import {", "import { AbilityBuilder as Builder,")
    .replace("new AbilityBuilder(", "new Builder(");
  const scenario = scenarios.find(scenario => scenario.id === "abac")!;
  expect(compileEditedAbility(draft, "abac")(scenario.seed.identities[0]).rules)
    .toEqual(scenario.ability(scenario.seed.identities[0]).rules);
});

it("isolates mutations to the simulated identity", () => {
  const draft = abilitySource("abac").replace("  return build();", "  user.id = 'changed';\n  return build();");
  const user = { ...scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0] };
  const original = { ...user };
  compileEditedAbility(draft, "abac")(user);
  expect(user).toEqual(original);
});
