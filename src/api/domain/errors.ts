type ErrorCase = { code: string; message: string };

export type CategorizedError<Category extends string, Case extends ErrorCase> = {
  readonly category: Category;
  readonly code: Case["code"];
  readonly message: string;
  readonly details: Omit<Case, "code" | "message">;
};

export function invalidInput<const Case extends ErrorCase>(
  { code, message, ...details }: Case,
): CategorizedError<"invalid_input", Case> {
  return { category: "invalid_input", code, message, details };
}

export function accessDenied<const Case extends ErrorCase>(
  { code, message, ...details }: Case,
): CategorizedError<"access_denied", Case> {
  return { category: "access_denied", code, message, details };
}

export function notFound<const Case extends ErrorCase>(
  { code, message, ...details }: Case,
): CategorizedError<"not_found", Case> {
  return { category: "not_found", code, message, details };
}
