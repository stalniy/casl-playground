import type { DataModel, Entity } from "./model";
import { defaultSeeds } from "./default-data";

export function generateSeeds(model: DataModel) {
  const seeds: Record<string, Record<string, unknown>[]> = {};
  const remaining = new Set(model.entities.map(entity => entity.table));
  const byTable = new Map(model.entities.map(entity => [entity.table, entity]));
  while (remaining.size) {
    const next = [...remaining].find(table =>
      byTable
        .get(table)!
        .foreignKeys.every(fk => fk.target === table || !remaining.has(fk.target)));
    if (!next)
      throw new Error(
        `Cannot generate seeds: cyclic required foreign keys among ${[...remaining].join(", ")}.`,
      );
    const entity = byTable.get(next)!;
    seeds[next] = next === "users" ? defaultSeeds.users : [sample(entity, seeds, byTable)];
    remaining.delete(next);
  }
  return seeds;
}

function sample(
  entity: Entity,
  seeds: Record<string, Record<string, unknown>[]>,
  byTable: Map<string, Entity>,
) {
  const row: Record<string, unknown> = {};
  for (const column of entity.columns) {
    if (column.primaryKey && column.name === "id") {
      row[column.name] = `sample-${entity.table}`;
      continue;
    }
    if (column.defaultValue !== null || (!column.notNull && !column.primaryKey)) continue;
    if (column.enumValues?.length) {
      row[column.name] = column.enumValues[0];
      continue;
    }
    const field = column.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(?:\\b${field}\\b|"${field}")\\s*=\\s*ANY\\s*\\(ARRAY\\[`, "i");
    const check = entity.checks?.find(check => pattern.test(check));
    const choice = check?.match(/ARRAY\[\s*'((?:[^']|'')*)'/i);
    if (choice) row[column.name] = choice[1].replaceAll("''", "'");
    else if (/INT|REAL|NUM|DEC|FLOAT|DOUBLE/i.test(column.type)) row[column.name] = 1;
    else
      row[column.name]
        = column.name === "name" || column.name === "title"
          ? `Sample ${entity.name}`
          : `sample-${column.name}`;
  }
  for (const fk of entity.foreignKeys) {
    const target = byTable.get(fk.target);
    const targetRow = seeds[fk.target]?.[0];
    if (!target || !targetRow)
      throw new Error(
        `Cannot generate seeds for ${entity.table}: ${fk.target} has no referenced record.`,
      );
    for (let i = 0; i < fk.columns.length; i++) {
      const targetField = fk.targetColumns[i] || target.key[i];
      if (!(targetField in targetRow))
        throw new Error(
          `Cannot generate seeds for ${entity.table}: ${fk.target}.${targetField} is unavailable.`,
        );
      row[fk.columns[i]] = targetRow[targetField];
    }
  }
  return row;
}
