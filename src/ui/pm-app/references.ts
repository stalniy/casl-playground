import type { EntitySchema, EntityTypeMetadata, ForeignKey, Row } from "../../app/domain";
import { recordKey } from "../../utils";

type ListRecords = (entity: EntityTypeMetadata, filters?: URLSearchParams) => Promise<Row[]>;

export function managedFields(entity: EntityTypeMetadata, bound?: ForeignKey) {
  return new Set([
    ...(bound?.columns ?? []),
    ...(entity.bindings?.map(binding => binding.column) ?? []),
  ]);
}

export function matchesReference(
  fk: ForeignKey,
  row: Row,
  target: EntityTypeMetadata,
  candidate: Row,
) {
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
  const records = new Map(schema.entities.map(entity =>
    [entity.table, new Map<string | number, Row>()]));
  function add(entity: EntityTypeMetadata, row: Row) {
    const rows = records.get(entity.table)!;
    rows.set(entity.key.some(field => row[field] == null)
      ? rows.size
      : JSON.stringify(recordKey(entity, row)), row);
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

export async function loadTabRecords(
  schema: EntitySchema,
  entity: EntityTypeMetadata,
  list: ListRecords,
) {
  const rows = await list(entity);
  const records = indexAggregateRecords(schema, { [entity.table]: rows });
  const requests = new Map<string, {
    target: EntityTypeMetadata;
    columns: string[];
    references: { fk: ForeignKey; row: Row }[];
  }>();
  for (const fk of entity.foreignKeys) {
    const target = schema.rootEntityTypes.find(type => type.table === fk.target);
    if (!target || target.table === entity.table) continue;
    const columns = fk.targetColumns;
    const key = JSON.stringify([target.table, columns]);
    const request = requests.get(key) ?? { target, columns, references: [] };
    for (const row of rows) {
      if (fk.columns.every(column => row[column] != null)) request.references.push({ fk, row });
    }
    if (request.references.length) requests.set(key, request);
  }
  await Promise.all([...requests.values()].map(async ({ target, columns, references }) => {
    const filters = new URLSearchParams();
    columns.forEach((column, i) => {
      const field = target.key.length === 1 && target.key[0] === column ? "key" : column;
      const values = new Set(references.map(({ fk, row }) => String(row[fk.columns[i]])));
      filters.set(`filters.${field}`, [...values].join(","));
    });
    const related = await list(target, filters);
    const matched = related.filter(candidate => references.some(({ fk, row }) =>
      matchesReference(fk, row, target, candidate)));
    const indexed = new Map<string | number, Row>(records[target.table].map((row, index) => [
      target.key.some(field => row[field] == null) ? index : JSON.stringify(recordKey(target, row)),
      row,
    ]));
    for (const row of matched) {
      indexed.set(target.key.some(field => row[field] == null)
        ? indexed.size
        : JSON.stringify(recordKey(target, row)), row);
    }
    records[target.table] = [...indexed.values()];
  }));
  return records;
}

export async function loadFormRecords(
  schema: EntitySchema,
  entity: EntityTypeMetadata,
  row: Row | undefined,
  list: ListRecords,
) {
  const targets = new Set<EntityTypeMetadata>();
  function visit(type: EntityTypeMetadata, path: string[], bound?: ForeignKey) {
    const managed = managedFields(type, bound);
    for (const fk of type.foreignKeys) {
      if (fk.columns.every(column => managed.has(column))) continue;
      const target = schema.rootEntityTypes.find(item => item.table === fk.target);
      if (target) targets.add(target);
    }
    const nextPath = [...path, type.table];
    for (const embedding of type.embeddings ?? []) {
      const child = schema.entities.find(item => item.table === embedding.table)!;
      if (nextPath.includes(child.table)) continue;
      for (const fk of child.foreignKeys.filter(item => embedding.foreignKeys.includes(item.id))) {
        visit(child, nextPath, fk);
      }
    }
  }
  visit(entity, []);
  const options = indexAggregateRecords(schema, { [entity.table]: row ? [row] : [] });
  await Promise.all([...targets].map(async (target) => {
    options[target.table] = await list(target);
  }));
  return options;
}
