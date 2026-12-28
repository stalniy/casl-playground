import type { EntityTypeMetadata, Row } from "../../app/domain";
import { recordKey } from "../../utils";

export const routeKey = (entity: EntityTypeMetadata, row: Row) =>
  encodeURIComponent(JSON.stringify(recordKey(entity, row)));
