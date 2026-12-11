export type Value = string | number | boolean | null | Value[] | { [key: string]: Value };

function fail(message: string): never {
  throw new Error(message);
}
function isRecord(value: Value): value is Record<string, Value> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateCondition(condition: Value) {
  if (!isRecord(condition) || !Object.keys(condition).length)
    fail("Use a nonempty condition object, or omit it.");
  for (const [field, value] of Object.entries(condition)) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(field)) fail(`Invalid condition field “${field}”.`);
    if (isRecord(value) && Object.hasOwn(value, "$elemMatch")) {
      if (
        !isRecord(value)
        || Object.keys(value).length !== 1
        || !Object.hasOwn(value, "$elemMatch")
      ) {
        fail("Use one $elemMatch predicate for a relationship.");
      }
      validateCondition(value.$elemMatch);
    }
    else {
      if (
        typeof value === "string"
        || typeof value === "number"
        || value === null
        || typeof value === "boolean"
      )
        continue;
      if (!isRecord(value) || !Object.keys(value).length)
        fail(`Use a supported condition for “${field}”.`);
      for (const [operator, operand] of Object.entries(value)) {
        const allowed = ["$eq", "$ne", "$in", "$nin"];
        if (!allowed.includes(operator))
          fail(`Operator “${operator}” is unavailable on “${field}”.`);
        if (operator === "$in" || operator === "$nin") {
          if (
            !Array.isArray(operand)
            || operand.length === 0
            || !operand.every(item => typeof item === "string" || typeof item === "number")
          ) {
            fail(`“${operator}” expects a nonempty array of values.`);
          }
        }
        else if (!["string", "number", "boolean"].includes(typeof operand) && operand !== null)
          fail(`“${operator}” expects a scalar.`);
      }
    }
  }
}
