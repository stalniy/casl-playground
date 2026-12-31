import type { ApiContext } from "./context.ts";
import type { DomainError, Result } from "../domain/result.ts";

export function errorResponse(c: ApiContext, error: DomainError) {
  const status = { "invalid": 400, "denied": 403, "not-found": 404 } as const;
  return c.json({ error: error.message, kind: error.kind }, status[error.kind]);
}

export function unexpectedErrorResponse(error: unknown, c: ApiContext) {
  console.error("CASL Playground API", error);
  const message = error instanceof Error ? error.message : String(error);
  return c.json({ error: `Playground database request failed. ${message}` }, 500);
}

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
