import type { EntitySchema, EntityType, ForeignKey, Row } from "../../app/domain";
import { recordKey } from "../../utils";

export function matchesReference(fk: ForeignKey, row: Row, target: EntityType, candidate: Row) {
  return fk.columns.every((column, i) =>
    row[column] != null && row[column] === candidate[fk.targetColumns[i] || target.key[i]]);
}

export function embeddedRows(row: Row | undefined, field: string): Row[] {
  const value = row?.[field];
  return Array.isArray(value)
    ? value.filter((item): item is Row =>
        item !== null && typeof item === "object" && !Array.isArray(item))
    : [];
}

export function indexAggregateRecords(schema: EntitySchema, roots: Record<string, Row[]>) {
  const records = new Map(schema.entities.map(entity => [entity.table, new Map<string, Row>()]));
  function add(entity: EntityType, row: Row) {
    const rows = records.get(entity.table)!;
    rows.set(JSON.stringify(recordKey(entity, row)), row);
    for (const embedding of entity.embeddings ?? []) {
      const child = schema.entities.find(type => type.table === embedding.table)!;
      for (const value of embeddedRows(row, embedding.field)) add(child, value);
    }
  }
  for (const entity of schema.rootEntityTypes) {
    for (const row of roots[entity.table] ?? []) add(entity, row);
  }
  return Object.fromEntries([...records].map(([table, rows]) => [table, [...rows.values()]]));
}
