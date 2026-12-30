import "../src/ui/serviceWorker/lockdown";
import { describe, expect, it, vi } from "vitest";
import { compileAbilitySource } from "../src/api/app/compileAbilitySource";
import { getDefaultAbilitySource as defaultAbilitySource } from "../src/api/app/services/PolicyService";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";

vi.hoisted(() => vi.unstubAllGlobals());

describe(compileAbilitySource.name, () => {
  it("applies edits to the exported Claims starter with a typed builder", () => {
    const alice = defaultSeeds.users.find(user => user.id === "alice")!;
    const draft = defaultAbilitySource("claims")
      .replace("{ can, build }", "{ can, cannot, build }")
      .replace("  return build();", "  cannot('update:project');\n  return build();");

    const ability = compileAbilitySource(draft)(alice);
    expect(ability.can("read:project")).toBe(true);
    expect(ability.can("update:project")).toBe(false);
  });

  it("accepts the CASL package import in editable policy source", () => {
    const source = defaultAbilitySource("abac");
    expect(source).toMatch(/from ["']@casl\/ability["']/);
    expect(() => compileAbilitySource(source)(defaultSeeds.users[0])).not.toThrow();
    expect(() => compileAbilitySource(source.replace("@casl/ability", "other-package")))
      .toThrow(/Only imports from/);
  });

  it("requires explicit imports for CASL exports", () => {
    const source = `export function defineAbility() {
      return createMongoAbility([]);
    }`;
    const user = defaultSeeds.users[0];

    expect(() => compileAbilitySource(source)(user)).toThrow(/createMongoAbility/);
    expect(compileAbilitySource(`import { createMongoAbility } from '@casl/ability';\n${source}`)(user).rules)
      .toEqual([]);
  });

  it("rejects plain objects that imitate a CASL ability", () => {
    const source = `export function defineAbility() {
      return { can: () => true, rules: [] };
    }`;
    const user = defaultSeeds.users[0];

    expect(() => compileAbilitySource(source)(user)).toThrow("The ability definition must return a CASL ability.");
  });

  it("erases AppAbility definitions and annotations before evaluating rules", () => {
    const source = defaultAbilitySource("abac");
    const draft = source
      .replace("createMongoAbility }", "createMongoAbility, type MongoAbility }")
      .replace("import type { AppAbility, User }", "import type { User }")
      .replace("export function defineAbility", "interface ProjectScope { tenantId: string }\n"
      + "type AppAbility = MongoAbility<['read' | 'update' | 'manage', 'Project' | 'Workspace']>;\n"
      + "export function defineAbility")
      .replace("{ tenantId: user.tenantId }", "{ tenantId: user.tenantId } as const");

    const edited = compileAbilitySource(draft);
    const original = compileAbilitySource(source);
    for (const user of defaultSeeds.users) {
      expect(edited(user).rules).toEqual(original(user).rules);
    }
  });

  it("executes helpers, loops, computed properties, and array methods", () => {
    const draft = defaultAbilitySource("abac").replace("  return build();", `
    const actions = ['read', 'update'].map(action => action);
    function grant(action: string) { can(action, 'Project', { id: user['id'] }); }
    for (const action of actions) grant(action);
    return build();`);
    const user = defaultSeeds.users[0];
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
    const draft = defaultAbilitySource("abac").replace("  return build();", `  ${code}\n  return build();`);
    const user = defaultSeeds.users[0];

    expect(Object.isFrozen(Object.prototype)).toBe(true);
    expect(() => compileAbilitySource(draft)(user)).toThrow();
  });

  it("blocks browser APIs in module initialization", () => {
    expect(() => compileAbilitySource("fetch('/probe');\n" + defaultAbilitySource("abac")))
      .toThrow();
  });

  it("provides supported package imports with aliases", () => {
    const draft = defaultAbilitySource("abac")
      .replace("AbilityBuilder,", "AbilityBuilder as Builder,")
      .replace("new AbilityBuilder<", "new Builder<");
    expect(compileAbilitySource(draft)(defaultSeeds.users[0]).rules)
      .toEqual(compileAbilitySource(defaultAbilitySource("abac"))(defaultSeeds.users[0]).rules);
  });

  it("isolates mutations to the simulated identity", () => {
    const draft = defaultAbilitySource("abac").replace("  return build();", "  user.id = 'changed';\n  return build();");
    const user = { ...defaultSeeds.users[0] };
    const original = { ...user };
    compileAbilitySource(draft)(user);
    expect(user).toEqual(original);
  });
});
