import { describe, expect, it } from "vitest";
import { abilitySource } from "../src/components/playground/source";
import { compileAbilitySource } from "../src/auth/compile-ability-source";
import { scenarios } from "../src/scenarios";

describe(compileAbilitySource, () => {
  describe.each(scenarios.map(scenario => [scenario.id, scenario] as const))("%s editor starter", (_id, scenario) => {
    it("produces the same CASL rules as the original source for every identity", () => {
      const edited = compileAbilitySource(abilitySource(scenario.id));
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

    const ability = compileAbilitySource(draft)(alice);
    expect(ability.can("read:project", "all")).toBe(true);
    expect(ability.can("update:project", "all")).toBe(false);
  });

  it("accepts the CASL package import in editable policy source", () => {
    const source = abilitySource("abac");
    const abac = scenarios.find(scenario => scenario.id === "abac")!;
    expect(source).toMatch(/from ["']@casl\/ability["']/);
    expect(compileAbilitySource(source)(abac.seed.identities[0]).rules)
      .toEqual(abac.ability(abac.seed.identities[0]).rules);
    expect(() => compileAbilitySource(source.replace("@casl/ability", "other-package")))
      .toThrow(/Only imports from/);
  });

  it("requires explicit imports for CASL exports", () => {
    const source = `export function rulesFor() {
      return createMongoAbility([]);
    }`;
    const user = scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0];

    expect(() => compileAbilitySource(source)(user)).toThrow(/createMongoAbility/);
    expect(compileAbilitySource(`import { createMongoAbility } from '@casl/ability';\n${source}`)(user).rules)
      .toEqual([]);
  });

  it("rejects plain objects that imitate a CASL ability", () => {
    const source = `export function rulesFor() {
      return { can: () => true, rules: [] };
    }`;
    const user = scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0];

    expect(() => compileAbilitySource(source)(user)).toThrow("The ability definition must return a CASL ability.");
  });

  it("erases AppAbility definitions and annotations before evaluating rules", () => {
    const abac = scenarios.find(scenario => scenario.id === "abac")!;
    const draft = abilitySource("abac")
      .replace("createMongoAbility }", "createMongoAbility, type MongoAbility }")
      .replace("import type { AppAbility, User }", "import type { User }")
      .replace("export function rulesFor", "interface ProjectScope { tenantId: string }\n"
      + "type AppAbility = MongoAbility<['read' | 'update' | 'manage', 'Project' | 'Workspace']>;\n"
      + "export function rulesFor")
      .replace("{ tenantId: user.tenantId }", "{ tenantId: user.tenantId } as const");

    const edited = compileAbilitySource(draft);
    for (const user of abac.seed.identities) {
      expect(edited(user).rules).toEqual(abac.ability(user).rules);
    }
  });

  it("executes helpers, loops, computed properties, and array methods", () => {
    const draft = abilitySource("abac").replace("  return build();", `
    const actions = ['read', 'update'].map(action => action);
    function grant(action: string) { can(action, 'Project', { id: user['id'] }); }
    for (const action of actions) grant(action);
    return build();`);
    const user = scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0];
    expect(compileAbilitySource(draft)(user).rules.slice(-2)).toEqual([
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
    "new Function('return fetch')()('/probe');",
    "setTimeout(() => {}, 0);",
  ])("blocks browser APIs during evaluation (%s)", (code) => {
    const draft = abilitySource("abac").replace("  return build();", `  ${code}\n  return build();`);
    const user = scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0];
    expect(() => compileAbilitySource(draft)(user)).toThrow();
  });

  it("blocks browser APIs in module initialization", () => {
    expect(() => compileAbilitySource("fetch('/probe');\n" + abilitySource("abac")))
      .toThrow();
  });

  it("provides supported package imports with aliases", () => {
    const draft = abilitySource("abac")
      .replace("AbilityBuilder,", "AbilityBuilder as Builder,")
      .replace("new AbilityBuilder<", "new Builder<");
    const scenario = scenarios.find(scenario => scenario.id === "abac")!;
    expect(compileAbilitySource(draft)(scenario.seed.identities[0]).rules)
      .toEqual(scenario.ability(scenario.seed.identities[0]).rules);
  });

  it("isolates mutations to the simulated identity", () => {
    const draft = abilitySource("abac").replace("  return build();", "  user.id = 'changed';\n  return build();");
    const user = { ...scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0] };
    const original = { ...user };
    compileAbilitySource(draft)(user);
    expect(user).toEqual(original);
  });
});
