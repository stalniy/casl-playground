import type { EntityTypeMetadata } from "./app/domain.ts";

export function recordKey(entity: EntityTypeMetadata, record: Record<string, unknown>) {
  return Object.fromEntries(entity.key.map(field => [field, record[field]]));
}
