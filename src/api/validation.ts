import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { ApiContext } from "./context";

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const name = z.string().trim().min(1).max(80);
export const workspaceUpdate = z.strictObject({ name });

export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HTTPException(400, {
      message: result.error.issues.map(issue => issue.message).join(", "),
    });
  return result.data;
}

export async function body<T>(c: ApiContext, schema: z.ZodType<T>) {
  const value = await c.req.json().catch(() => {
    throw new HTTPException(400, { message: "Expected a JSON body." });
  });
  return validate(schema, value);
}
