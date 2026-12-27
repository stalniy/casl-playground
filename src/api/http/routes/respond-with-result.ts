import type { ApiContext } from "../context";
import { errorResponse } from "../error-response";
import type { DomainError, Result } from "../../domain/result";

export function respondWithResult<
  P extends string,
  T extends object | string | number | boolean | null,
>(
  handler: (c: ApiContext<P>) => Result<T, DomainError> | Promise<Result<T, DomainError>>,
): (c: ApiContext<P>) => Promise<Response> {
  return async (c: ApiContext<P>) => {
    const result = await handler(c);
    return result.ok ? c.json(result.value) : errorResponse(c, result.error);
  };
}
