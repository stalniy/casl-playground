export type Result<T, E> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export type DomainError = {
  kind: "invalid" | "denied" | "not-found";
  message: string;
};

export function success<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

export function failure(kind: DomainError["kind"], message: string): { ok: false; error: DomainError } {
  return { ok: false, error: { kind, message } };
}
