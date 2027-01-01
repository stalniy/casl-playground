import { invalidInput } from "../domain/errors.ts";
import { z } from "zod";
import type { ApiContext } from "./context.ts";
import { failure, success } from "../domain/result.ts";

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);

type ValidationErrors =
  | { code: "invalid_header"; header: string }
  | { code: "invalid_entity_key" }
  | { code: "invalid_body" };

export function validate<T, const Error extends ValidationErrors>(
  schema: z.ZodType<T>,
  value: unknown,
  errorDetails: Error,
) {
  const result = schema.safeParse(value);
  if (result.success) return success(result.data);

  const issues = result.error.issues;
  const error = { ...errorDetails, issues, message: issues.map(issue => issue.message).join(", ") };
  return failure(invalidInput(error));
}

export async function body<T>(c: ApiContext, schema: z.ZodType<T>) {
  let value: unknown;
  try {
    value = await c.req.json();
  }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return failure(invalidInput({ code: "invalid_json", message: "Expected a JSON body." }));
  }
  return validate(schema, value, { code: "invalid_body" });
}
