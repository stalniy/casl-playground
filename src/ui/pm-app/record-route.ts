import type { EntityTypeMetadata, Row } from "../../app/domain.ts";
import { recordKey } from "../../utils.ts";

export const routeKey = (entity: EntityTypeMetadata, row: Row) =>
  encodeURIComponent(JSON.stringify(recordKey(entity, row)));
