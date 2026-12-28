import type { Faker } from "@faker-js/faker";
import { faker } from "@faker-js/faker/locale/en";
import type { EntityTypeMetadata } from "../../../app/domain";
import { EntitySchema } from "../../domain/EntitySchema";
import { defaultSeeds } from "./defaultSeeds";
import { dateHint, genColumnValue } from "./genColumnValue";
import { failure, success } from "../../domain/result";

export async function generateSeeds(schema: EntitySchema) {
  const seeds: Record<string, Record<string, unknown>[]> = {};
  const entityTypes = schema.listEntityTypeMetadata();
  const remaining = new Set(entityTypes.map(entity => entity.table));
  const byTable = new Map(entityTypes.map(entity => [entity.table, entity]));
  while (remaining.size) {
    const next = [...remaining].find(table =>
      byTable
        .get(table)!
        .foreignKeys.every(fk => fk.target === table || !remaining.has(fk.target)));
    if (!next)
      return failure("invalid", `Cannot generate seeds: cyclic required foreign keys among ${[...remaining].join(", ")}.`);
    const entity = byTable.get(next)!;
    if (next === "users") {
      const rows = [];
      for (const { id, name, role, tenantId } of defaultSeeds.users) {
        const row = sample(entity, seeds, byTable, faker, { id, role, tenantId, name });
        if (!row.ok) return row;
        rows.push(row.value);
      }
      seeds[next] = rows;
    }
    else {
      const rows = sampleRows(entity, seeds, byTable);
      if (!rows.ok) return rows;
      seeds[next] = rows.value;
    }
    remaining.delete(next);
  }
  return success(seeds);
}

function sampleRows(
  entity: EntityTypeMetadata,
  seeds: Record<string, Record<string, unknown>[]>,
  byTable: Map<string, EntityTypeMetadata>,
) {
  const count = faker.number.int({ min: 3, max: 15 });
  const rows: Record<string, unknown>[] = [];
  const constraints = [entity.key, ...entity.unique ?? []];
  for (let attempt = 0; rows.length < count && attempt < count * 20; attempt++) {
    const sampled = sample(entity, seeds, byTable, faker);
    if (!sampled.ok) return sampled;
    const row = sampled.value;
    const duplicate = rows.some(previous => constraints.some(fields =>
      fields.length > 0 && fields.every(field =>
        row[field] != null && row[field] === previous[field])));
    if (!duplicate) rows.push(row);
  }
  return success(rows);
}

function sample(
  entity: EntityTypeMetadata,
  seeds: Record<string, Record<string, unknown>[]>,
  byTable: Map<string, EntityTypeMetadata>,
  faker: Faker,
  defaults: Record<string, unknown> = {},
) {
  const row: Record<string, unknown> = { ...defaults };
  const context = {};
  for (const column of entity.columns) {
    if (entity.foreignKeys.some(fk => fk.columns.includes(column.name))) continue;
    if (column.enumValues?.length) {
      row[column.name] = faker.helpers.arrayElement(column.enumValues);
      continue;
    }
    if (column.name in row) continue;
    const referenced = [...byTable.values()].some(source =>
      source.foreignKeys.some(fk => fk.target === entity.table
        && (fk.targetColumns.length ? fk.targetColumns : entity.key).includes(column.name)));
    const unique = entity.unique?.some(fields => fields.includes(column.name));
    if (column.defaultValue !== null && !column.primaryKey && !referenced && !unique
      && !dateHint(column.name))
      continue;
    const field = column.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(?:\\b${field}\\b|"${field}")\\s*=\\s*ANY\\s*\\(ARRAY\\[`, "i");
    const check = entity.checks?.find(check => pattern.test(check));
    const choices = check?.match(/ARRAY\[(.*?)\]/i)?.[1]
      .matchAll(/'((?:[^']|'')*)'/g);
    const labels = choices ? [...choices].map(match => match[1].replaceAll("''", "'")) : [];
    row[column.name] = labels.length
      ? faker.helpers.arrayElement(labels)
      : genColumnValue(column, entity, faker, context);
  }
  for (const fk of entity.foreignKeys) {
    const target = byTable.get(fk.target);
    const targets = seeds[fk.target];
    const targetRow = fk.target === entity.table
      ? row
      : targets?.length ? faker.helpers.arrayElement(targets) : undefined;
    if (!target || !targetRow)
      return failure("invalid", `Cannot generate seeds for ${entity.table}: ${fk.target} has no referenced record.`);
    for (let i = 0; i < fk.columns.length; i++) {
      const targetField = fk.targetColumns[i] || target.key[i];
      if (!(targetField in targetRow))
        return failure("invalid", `Cannot generate seeds for ${entity.table}: ${fk.target}.${targetField} is unavailable.`);
      row[fk.columns[i]] = targetRow[targetField];
    }
  }
  return success(row);
}
