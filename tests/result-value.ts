import type { Result } from "../src/api/domain/result.ts";

export function resultValue<T>(result: Result<T, { message: string }>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}
