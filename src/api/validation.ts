import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { ApiContext } from './context';

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const name = z.string().trim().min(1).max(80);
export const workspaceUpdate = z.strictObject({ name });

export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HTTPException(400, { message: result.error.issues.map(issue => issue.message).join(', ') });
  return result.data;
}

export async function body<T>(c: ApiContext, schema: z.ZodType<T>) {
  const value = await c.req.json().catch(() => { throw new HTTPException(400, { message: 'Expected a JSON body.' }); });
  return validate(schema, value);
}

export async function input(c: ApiContext) {
  return c.req.json().catch(() => problem(400, 'Expected a JSON request body.'));
}

export function session(c: ApiContext) {
  return validate(identifier, c.req.header('x-playground-session'));
}

export function caseId(c: ApiContext) {
  return validate(identifier, c.req.param('id'));
}

export async function validated<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    return problem(422, error instanceof Error ? error.message : String(error));
  }
}

export function problem(status: 400 | 403 | 404 | 405 | 409 | 422, message: string): never {
  throw new HTTPException(status, { message });
}
