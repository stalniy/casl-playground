import { z } from "zod";
import type { ApiContext } from "./context.ts";
import { failure, success } from "../domain/result.ts";

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);

export function validate<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  return result.success
    ? success(result.data)
    : failure("invalid", result.error.issues.map(issue => issue.message).join(", "));
}

export async function body<T>(c: ApiContext, schema: z.ZodType<T>) {
  let value: unknown;
  try {
    value = await c.req.json();
  }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return failure("invalid", "Expected a JSON body.");
  }
  return validate(schema, value);
}
