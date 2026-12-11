import { subject } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { abilityFromRules, copyRuleData, maxRuleBytes, maxRules, validateRules } from "../src/auth/validated-rules";
import { scenarios } from "../src/scenarios";

describe("validated rule boundary", () => {
  it("preserves every starter rule and decisions with fresh abilities", () => {
    for (const scenario of scenarios) for (const user of scenario.seed.identities) {
      const original = scenario.ability(user);
      const ability = abilityFromRules(original.rules, scenario.id);
      expect(ability.rules).toEqual(original.rules);
      expect(ability.rules).not.toBe(original.rules);
    }
  });
  it("preserves deny precedence and accepts no rules", () => {
    const ability = abilityFromRules([{ action: "read", subject: "Project" }, { action: "read", subject: "Project", inverted: true }], "abac");
    expect(ability.can("read", "Project")).toBe(false);
    expect(abilityFromRules([], "abac").can("read", "Project")).toBe(false);
  });
  it.each([
    [{ action: "read", subject: "Project", fields: ["name"] }],
    [{ action: "read", subject: "Project", conditions: { age: { $gt: 1 } } }],
    [{ action: "read", subject: "Project", extra: true }],
    [{ action: "read", subject: "Project", reason: () => 1 }],
    [{ action: "read", subject: "Project", conditions: { age: Infinity } }],
  ])("rejects unsupported rule data", (rules) => {
    expect(() => validateRules(rules, "abac")).toThrow();
  });
  it("bounds count, byte size and depth and rejects cycles", () => {
    const rule = { action: "read", subject: "Project" };
    expect(validateRules(Array(maxRules).fill(rule), "abac")).toHaveLength(maxRules);
    expect(() => validateRules(Array(maxRules + 1).fill(rule), "abac")).toThrow();
    expect(() => copyRuleData([{ ...rule, reason: "x".repeat(maxRuleBytes) }])).toThrow();
    let nested: unknown = 1;
    for (let i = 0; i < 32; i++) nested = [nested];
    expect(() => copyRuleData([nested])).toThrow();
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(() => copyRuleData([cycle])).toThrow();
  });
});

it("accepts exact byte and depth limits and rejects the next byte or container", () => {
  const rule = { action: "read", subject: "Project", reason: "" };
  const overhead = new TextEncoder().encode(JSON.stringify([rule])).length;
  rule.reason = "x".repeat(maxRuleBytes - overhead);
  expect(validateRules([rule], "abac")).toHaveLength(1);
  expect(() => validateRules([{ ...rule, reason: `${rule.reason}x` }], "abac")).toThrow(/256 KiB/);
  let nested: unknown = 1;
  for (let i = 0; i < 31; i++) nested = [nested];
  expect(copyRuleData([nested])).toHaveLength(1);
  expect(() => copyRuleData([[nested]])).toThrow(/deeply/);
});

it.each([
  new Date(),
  new Map(),
  new Set(),
  /x/,
  NaN,
  -Infinity,
  undefined,
  Symbol("rule"),
  { action: "read", subject: "Project", [Symbol("hidden")]: true },
  Object.assign([1], { extra: 2 }),
  Array(1),
])("rejects non-plain data and descriptors at the boundary (%s)", (value) => {
  expect(() => copyRuleData([value])).toThrow(/Invalid rules/);
});

it("rejects accessor properties without invoking them", () => {
  let accessed = false;
  const rule = Object.defineProperty({}, "action", { get() {
    accessed = true;
    return "read";
  }, enumerable: true });
  expect(() => copyRuleData([rule])).toThrow(/Invalid rules/);
  expect(accessed).toBe(false);
});

it("preserves every starter permission decision, including relationship predicates", () => {
  for (const scenario of scenarios) for (const user of scenario.seed.identities) {
    const original = scenario.ability(user);
    const copied = abilityFromRules(original.rules, scenario.id);
    for (const action of ["read", "update", "delete"]) for (const project of scenario.seed.projects) {
      const target = scenario.id === "claims" ? "all" : subject("Project", { ...project });
      const permission = scenario.id === "claims" ? `${action}:project` : action;
      expect(copied.can(permission, target), `${scenario.id}/${user.id}/${project.id}/${action}`)
        .toBe(original.can(permission, target));
    }
  }
});
