import { invalidInput } from "../errors.ts";
import { faker } from "@faker-js/faker/locale/en";
import type { Identity } from "../../../app/domain.ts";
import type { EntitySchema, LoadedEntityTypeMetadata } from "../EntitySchema.ts";
import { dateHint, genColumnValue } from "./genColumnValue.ts";
import { failure, success } from "../result.ts";

type SeedRow = Record<string, unknown>;

export async function generateSeeds(schema: EntitySchema, identities: readonly Identity[]) {
  const seeds: Record<string, SeedRow[]> = Object.create(null);
  const entities = schema.listEntityTypeMetadata();
  const byTable = new Map(entities.map(entity => [entity.table, entity]));
  const remaining = new Set(entities);
  const available: Record<string, SeedRow[]> = Object.create(null);

  for (const entity of entities) {
    const referenced = schema.incomingForeignKeysFor(entity.table).flatMap(({ foreignKey }) =>
      foreignKey.targetColumns.length ? foreignKey.targetColumns : entity.key);
    const stableFields = [...entity.key, ...entity.unique?.flat() ?? [], ...referenced];
    if (entity.foreignKeys.some(fk => fk.columns.some(column => stableFields.includes(column)))) {
      continue;
    }
    const rows = sampleRows(entity, identities, defaults =>
      success(sampleColumns(entity, schema, defaults)));
    if (!rows.ok) return rows;
    available[entity.table] = rows.value;
  }

  while (remaining.size) {
    const pending = [...remaining];
    const next = pending.find(entity => entity.foreignKeys.every(fk =>
      fk.target === entity.table || !byTable.has(fk.target) || fk.target in seeds))
    ?? pending.find(entity => entity.foreignKeys.every(fk =>
      fk.target === entity.table || !byTable.has(fk.target) || fk.target in available));
    if (!next) {
      const first = pending.find(entity => !(entity.table in available))!;
      const unresolved = new Set([first]);
      for (const entity of unresolved) {
        for (const { target } of entity.foreignKeys) {
          if (!(target in available) && byTable.has(target)) unresolved.add(byTable.get(target)!);
        }
      }
      const generated = sampleLinkedRows([...unresolved], available, byTable, schema, identities);
      if (!generated.ok) return generated;
      Object.assign(seeds, generated.value);
      Object.assign(available, generated.value);
      for (const entity of unresolved) remaining.delete(entity);
      continue;
    }
    const preallocated = available[next.table];
    if (preallocated) {
      for (const row of preallocated) {
        const linked = copyReferences(next, row, available, byTable);
        if (!linked.ok) return linked;
      }
    }
    else {
      const sampled = sampleRows(next, identities, defaults =>
        copyReferences(next, sampleColumns(next, schema, defaults), available, byTable));
      if (!sampled.ok) return sampled;
      available[next.table] = sampled.value;
    }
    seeds[next.table] = available[next.table];
    remaining.delete(next);
  }
  return success(seeds);
}

function sampleRows(
  entity: LoadedEntityTypeMetadata,
  identities: readonly Identity[],
  sample: (defaults?: SeedRow) => ReturnType<typeof copyReferences>,
) {
  const rows: SeedRow[] = [];
  if (entity.table === "users") {
    for (const identity of identities) {
      const sampled = sample(identityDefaults(identity));
      if (!sampled.ok) return sampled;
      rows.push(sampled.value);
    }
    return success(rows);
  }
  const count = faker.number.int({ min: 3, max: 15 });
  const constraints = [entity.key, ...entity.unique ?? []];
  for (let attempt = 0; rows.length < count && attempt < count * 20; attempt++) {
    const sampled = sample();
    if (!sampled.ok) return sampled;
    if (!hasDuplicate(sampled.value, rows, constraints)) rows.push(sampled.value);
  }
  return success(rows);
}

function copyReferences(
  entity: LoadedEntityTypeMetadata,
  row: SeedRow,
  seeds: Record<string, SeedRow[]>,
  byTable: Map<string, LoadedEntityTypeMetadata>,
) {
  for (const fk of entity.foreignKeys) {
    const target = byTable.get(fk.target);
    const targets = seeds[fk.target];
    const targetRow = fk.target === entity.table
      ? row
      : targets?.length ? faker.helpers.arrayElement(targets) : undefined;
    if (!target || !targetRow) return unavailableReference(entity.table, fk.target);
    for (let i = 0; i < fk.columns.length; i++) {
      const targetField = fk.targetColumns[i] || target.key[i];
      if (!(targetField in targetRow))
        return unavailableField(entity.table, fk.target, targetField);
      row[fk.columns[i]] = targetRow[targetField];
    }
  }
  return success(row);
}

function sampleColumns(
  entity: LoadedEntityTypeMetadata,
  schema: EntitySchema,
  defaults: SeedRow = {},
) {
  const row: SeedRow = { ...defaults };
  const context = {};
  for (const column of entity.columns) {
    if (entity.foreignKeys.some(fk => fk.columns.includes(column.name))) continue;
    const { type, seedChoices } = column;
    if (type.kind === "enum" && type.values.length) {
      row[column.name] = faker.helpers.arrayElement(type.values);
      continue;
    }
    if (column.name in row) continue;
    const referenced = schema.incomingForeignKeysFor(entity.table).some(({ foreignKey }) => {
      const fields = foreignKey.targetColumns.length ? foreignKey.targetColumns : entity.key;
      return fields.includes(column.name);
    });
    const unique = entity.unique?.some(fields => fields.includes(column.name));
    if (column.defaultValue !== null && !column.primaryKey && !referenced && !unique
      && !dateHint(column.name))
      continue;
    row[column.name] = seedChoices?.length
      ? faker.helpers.arrayElement(seedChoices)
      : genColumnValue(type, column.name, entity, faker, context);
  }
  return row;
}

function hasDuplicate(row: SeedRow, rows: SeedRow[], constraints: readonly (readonly string[])[]) {
  return rows.some(previous => constraints.some(fields =>
    fields.length > 0 && fields.every(field =>
      row[field] != null && row[field] === previous[field])));
}

function sampleLinkedRows(
  group: LoadedEntityTypeMetadata[],
  seeds: Record<string, SeedRow[]>,
  byTable: Map<string, LoadedEntityTypeMetadata>,
  schema: EntitySchema,
  identities: readonly Identity[],
) {
  const hasUsers = group.some(entity => entity.table === "users");
  const count = hasUsers ? identities.length : faker.number.int({ min: 3, max: 15 });
  const generated = Object.fromEntries(group.map(entity => [entity.table, [] as SeedRow[]]));
  const constraints = new Map(group.map(entity => [
    entity.table,
    [entity.key, ...entity.unique ?? []],
  ]));
  let accepted = 0;
  for (let attempt = 0; accepted < count && attempt < count * 20; attempt++) {
    const identity = identities[accepted];
    const rows = new Map(group.map(entity => [
      entity.table,
      sampleColumns(entity, schema, entity.table === "users" ? identityDefaults(identity) : undefined),
    ]));
    const linked = linkRows(group, rows, seeds, byTable);
    if (!linked.ok) return linked;
    if (!linked.value || group.some(({ table }) =>
      hasDuplicate(rows.get(table)!, generated[table], constraints.get(table)!))) continue;
    for (const [table, row] of rows) generated[table].push(row);
    accepted++;
  }
  if (!accepted || (hasUsers && accepted < count)) {
    return failure(invalidInput({
      code: "seed_reference_unavailable",
      message: `Cannot generate compatible seed rows for ${group.map(entity => entity.table).join(", ")}.`,
    }));
  }
  return success(generated);
}

function identityDefaults({ id, name, role, tenantId }: Identity) {
  return { id, role, tenantId, name };
}

interface SeedField {
  row: SeedRow;
  name: string;
  fixed: boolean;
  group: Set<SeedField>;
}

function linkRows(
  entities: LoadedEntityTypeMetadata[],
  rows: Map<string, SeedRow>,
  seeds: Record<string, SeedRow[]>,
  byTable: Map<string, LoadedEntityTypeMetadata>,
) {
  const fields = new Map<SeedRow, Map<string, SeedField>>();
  const groups = new Set<Set<SeedField>>();

  function field(row: SeedRow, name: string, fixed: boolean) {
    let columns = fields.get(row);
    if (!columns) fields.set(row, columns = new Map());
    let found = columns.get(name);
    if (!found) {
      const group = new Set<SeedField>();
      found = { row, name, fixed, group };
      group.add(found);
      groups.add(group);
      columns.set(name, found);
    }
    return found;
  }

  for (const entity of entities) {
    const row = rows.get(entity.table)!;
    for (const fk of entity.foreignKeys) {
      const target = byTable.get(fk.target);
      const candidates = seeds[fk.target];
      const internal = rows.get(fk.target);
      const targetRow = internal
        ?? (candidates?.length ? faker.helpers.arrayElement(candidates) : undefined);
      if (!target || !targetRow) return unavailableReference(entity.table, fk.target);
      for (const [index, column] of fk.columns.entries()) {
        const name = fk.targetColumns[index] || target.key[index];
        if (!internal && !(name in targetRow))
          return unavailableField(entity.table, fk.target, name);
        const source = field(row, column, false);
        const dest = field(targetRow, name, !internal);
        if (source.group === dest.group) continue;
        groups.delete(dest.group);
        for (const member of dest.group) {
          source.group.add(member);
          member.group = source.group;
        }
      }
    }
  }

  const entityByRow = new Map(entities.map(entity => [rows.get(entity.table)!, entity]));
  for (const group of groups) {
    const members = [...group];
    const fixed = members.filter(field => field.fixed);
    const anchor = fixed[0] ?? members.find(({ row, name }) => name in row) ?? members[0];
    const value = anchor.name in anchor.row
      ? anchor.row[anchor.name]
      : sampleLinkedField(entityByRow.get(anchor.row)!, anchor.name);
    const encoded = JSON.stringify(value);
    if (fixed.some(({ row, name }) => JSON.stringify(row[name]) !== encoded)) return success(false);
    for (const { row, name, fixed } of members) {
      if (!fixed) row[name] = value;
    }
  }
  return success(true);
}

function sampleLinkedField(entity: LoadedEntityTypeMetadata, name: string) {
  const column = entity.columns.find(column => column.name === name)!;
  return column.seedChoices?.length
    ? faker.helpers.arrayElement(column.seedChoices)
    : genColumnValue(column.type, name, entity, faker);
}

function unavailableReference(table: string, target: string) {
  return failure(invalidInput({
    code: "seed_reference_unavailable",
    table,
    target,
    message: `Cannot generate seeds for ${table}: ${target} has no referenced record.`,
  }));
}

function unavailableField(table: string, target: string, field: string) {
  return failure(invalidInput({
    code: "seed_reference_field_unavailable",
    table,
    target,
    field,
    message: `Cannot generate seeds for ${table}: ${target}.${field} is unavailable.`,
  }));
}
