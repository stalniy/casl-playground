import type { EntityType, Row } from "../../app/domain";
import { recordKey } from "../../utils";

export const routeKey = (entity: EntityType, row: Row) =>
  encodeURIComponent(JSON.stringify(recordKey(entity, row)));
