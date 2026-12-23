import type { EntityType, ForeignKey, Row } from "../../app/domain";

export function matchesReference(fk: ForeignKey, row: Row, target: EntityType, candidate: Row) {
  return fk.columns.every((column, i) =>
    row[column] != null && row[column] === candidate[fk.targetColumns[i] || target.key[i]]);
}
