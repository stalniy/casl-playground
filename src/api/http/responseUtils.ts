import type { accessDenied, invalidInput, notFound } from "../domain/errors.ts";
import type { ApiContext } from "./context.ts";
import type { Result } from "../domain/result.ts";

type ResponseError = ReturnType<typeof invalidInput | typeof accessDenied | typeof notFound>;

const responseByCategory = {
  invalid_input: { status: 400, kind: "invalid" },
  access_denied: { status: 403, kind: "denied" },
  not_found: { status: 404, kind: "not-found" },
} as const satisfies Record<ResponseError["category"], { status: 400 | 403 | 404; kind: string }>;

export function errorResponse(c: ApiContext, error: ResponseError) {
  const { status, kind } = responseByCategory[error.category];
  return c.json({ error: error.message, kind, code: error.code }, status);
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
  handler: (c: ApiContext<P>) => Result<T, ResponseError> | Promise<Result<T, ResponseError>>,
): (c: ApiContext<P>) => Promise<Response> {
  return async (c: ApiContext<P>) => {
    const result = await handler(c);
    return result.ok ? c.json(result.value) : errorResponse(c, result.error);
  };
}
