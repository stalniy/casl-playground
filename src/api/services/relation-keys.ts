import { z } from "zod";
import { HTTPException } from "hono/http-exception";
import { keyId, type Entity, type Row } from "../db/model";

export const keySchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));

export function relationKeys(entity: Entity, values: unknown[], field: string): Row[] {
  const keys = values.map((value) => {
    const key = (typeof value === "string" || typeof value === "number") && entity.key.length === 1
      ? { [entity.key[0]]: value }
      : value;
    const parsed = keySchema.safeParse(key);
    if (!parsed.success || Object.keys(parsed.data).length !== entity.key.length
      || entity.key.some(field => parsed.data[field] == null || parsed.data[field] === ""))
      throw new HTTPException(400, { message: `Malformed key in ${field}.` });
    return parsed.data;
  });
  const ids = keys.map(key => keyId(entity, key));
  if (new Set(ids).size !== ids.length)
    throw new HTTPException(400, { message: `Duplicate key in ${field}.` });
  return keys;
}
