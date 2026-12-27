import type { ApiContext } from "./context";
import type { DomainError } from "../domain/result";

export function errorResponse(c: ApiContext, error: DomainError) {
  const status = { "invalid": 400, "denied": 403, "not-found": 404 } as const;
  return c.json({ error: error.message, kind: error.kind }, status[error.kind]);
}

export function unexpectedErrorResponse(error: unknown, c: ApiContext) {
  console.error("CASL Playground API", error);
  const message = error instanceof Error ? error.message : String(error);
  return c.json({ error: `Playground database request failed. ${message}` }, 500);
}
