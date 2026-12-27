import type { DomainError, Result } from "../src/api/domain/result";

export function resultValue<T>(result: Result<T, DomainError>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}
