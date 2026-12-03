type ServiceError = {
  kind: 'invalid' | 'forbidden' | 'conflict';
  message: string;
};

export type Result<T> = { ok: true; value: T } | { ok: false; value: ServiceError };

export function success<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function failure(kind: ServiceError['kind'], message: string): Result<never> {
  return { ok: false, value: { kind, message } };
}

export function forbidden() {
  return failure('forbidden', 'The current CASL ability does not grant access to this operation or record.');
}
