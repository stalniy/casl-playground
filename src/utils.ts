import type { EntityType } from "./app/domain";

export function recordKey(entity: EntityType, record: Record<string, unknown>) {
  return Object.fromEntries(entity.key.map(field => [field, record[field]]));
}
