import { Ability, createMongoAbility, type AnyAbility, type RawRuleOf } from "@casl/ability";
import type { ScenarioId } from "../app/domain";
import { validateCondition, type Value } from "./rule-conditions";

export const maxRules = 1024;
export const maxRuleBytes = 256 * 1024;
export const maxRuleDepth = 32;

function invalid(message: string): never {
  throw new Error(`Invalid rules: ${message}`);
}

export function copyRuleData(input: unknown): Value[] {
  if (!Array.isArray(input) || input.length > maxRules) invalid("expected at most 1,024 rules.");
  const active = new Set<object>();
  let bytes = 0;
  const encoder = new TextEncoder();
  const add = (value: string) => {
    bytes += encoder.encode(value).length;
    if (bytes > maxRuleBytes) invalid("rule data exceeds 256 KiB.");
  };
  function copy(value: unknown, depth: number): Value {
    if (value === null || typeof value === "boolean" || typeof value === "string"
      || (typeof value === "number" && Number.isFinite(value))) {
      add(JSON.stringify(value));
      return value;
    }
    if (typeof value !== "object" || value === null) return invalid("expected plain JSON data.");
    if (depth > maxRuleDepth) return invalid("rule data is nested too deeply.");
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (array
      ? prototype !== Array.prototype
      : prototype !== Object.prototype && prototype !== null)
      return invalid("expected plain objects and arrays.");
    if (active.has(value)) return invalid("cyclic rule data.");
    active.add(value);
    const keys = Reflect.ownKeys(value);
    if (keys.some(key => typeof key === "symbol")) return invalid("symbol properties are not supported.");
    const result: Value[] | Record<string, Value> = array ? [] : {};
    const properties = keys.filter(key => !(array && key === "length")) as string[];
    if (array && (properties.length !== value.length
      || properties.some((key, index) => key !== String(index))))
      return invalid("arrays must contain only indexed values.");
    add(array ? "[]" : "{}");
    for (const [index, key] of properties.entries()) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor))
        return invalid("properties must be enumerable data properties.");
      if (index) add(",");
      if (!array) add(`${JSON.stringify(key)}:`);
      const item = copy(descriptor.value, depth + 1);
      if (Array.isArray(result)) result.push(item);
      else Object.defineProperty(result, key, {
        value: item,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    active.delete(value);
    return result;
  }
  return copy(input, 1) as Value[];
}

function argument(value: Value | undefined, allowed: RegExp | string[], label: string) {
  const values = Array.isArray(value) ? value : [value];
  if (!values.length || values.some(item => typeof item !== "string"
    || !(Array.isArray(allowed) ? allowed.includes(item) : allowed.test(item))))
    invalid(`unsupported ${label}.`);
}

export function validateRules(input: unknown, scenario: ScenarioId): RawRuleOf<AnyAbility>[] {
  const rules = copyRuleData(input);
  for (const rule of rules) {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) invalid("each rule must be an object.");
    if (Object.keys(rule).some(key => !["action", "subject", "inverted", "conditions", "reason"].includes(key)))
      invalid("unsupported rule property.");
    if (rule.inverted !== undefined && typeof rule.inverted !== "boolean") invalid("inverted must be boolean.");
    if (rule.reason !== undefined && typeof rule.reason !== "string") invalid("reason must be a string.");
    if (scenario === "claims") {
      argument(rule.action, /^(read|create|update|delete|manage):[a-z][a-z0-9_]*$/, "action");
      if (rule.subject !== undefined) argument(rule.subject, ["all"], "subject");
      if (rule.conditions !== undefined) invalid("claims cannot have conditions.");
    }
    else {
      argument(rule.action, ["read", "create", "update", "delete", "manage"], "action");
      argument(rule.subject, /^[A-Za-z][A-Za-z0-9_]*$/, "subject");
      if (rule.conditions !== undefined) {
        try {
          validateCondition(rule.conditions);
        }
        catch (error) { invalid(error instanceof Error ? error.message : String(error)); }
      }
    }
  }
  return rules as unknown as RawRuleOf<AnyAbility>[];
}

export function abilityFromRules(input: unknown, scenario: ScenarioId): AnyAbility {
  const rules = validateRules(input, scenario);
  return scenario === "claims" ? new Ability(rules) : createMongoAbility(rules);
}
