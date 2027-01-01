export type Failure<E> = { ok: false; error: E };

export type Result<T, E> =
  | { ok: true; value: T }
  | Failure<E>;

export type ResultError<R> = Extract<Awaited<R>, Failure<unknown>>["error"];

export function success<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

export function failure<const E>(error: E): Failure<E> {
  return { ok: false, error };
}
