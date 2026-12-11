import type { Entity, ForeignKey, Row } from "../../api/db/model";

export function matchesReference(fk: ForeignKey, row: Row, target: Entity, candidate: Row) {
  return fk.columns.every((column, i) =>
    row[column] === candidate[fk.targetColumns[i] || target.key[i]]);
}
