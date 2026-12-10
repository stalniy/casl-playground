import type { OrmConnection } from './orms';
import { asObject, fromSql, selectFields } from './models';
import { insertRecord, transaction } from './records';
import { quote } from './sqlite';
import type { Field, Model, RecordData, UseCaseConfig } from '../../app/use-case/types';

function example(field: Field, index: number) {
  if (field.name === 'tenantId' || field.name === 'tenant_id') return index === 2 ? 'tenant-2' : 'tenant-1';
  if (field.name === 'userId' || field.name === 'user_id') return ['alice', 'noah', 'maya'][(index - 1) % 3];
  if (field.name === 'role') return 'manager';
  switch (field.type) {
    case 'integer':
    case 'number': return index;
    case 'boolean': return index % 2 === 0;
    case 'json': return {};
    case 'blob': return [index];
    default: return `${field.name.replaceAll('_', ' ')} ${index}`;
  }
}

function generatedRecord(model: Model, index: number, stored: Map<string, RecordData[]>) {
  const values: RecordData = Object.fromEntries(model.fields
    .filter(field => !field.generated && (!field.defaulted || !field.primary))
    .map(field => [field.name, example(field, index)]));
  for (const relation of model.relations.filter(item => item.cardinality !== 'many')) {
    const choices = stored.get(relation.target) ?? [];
    const related = choices[(index - 1) % choices.length];
    for (const [position, field] of relation.fields.entries()) {
      if (related) values[field] = related[relation.targetFields[position]];
      else if (model.fields.find(candidate => candidate.name === field)?.nullable) values[field] = null;
    }
  }
  return values;
}

function dependencyOrder(models: Model[]) {
  const pending = [...models];
  const ordered: Model[] = [];
  while (pending.length) {
    const next = pending.findIndex(model => model.relations.filter(item => item.cardinality !== 'many').every(relation =>
      relation.target === model.name || !pending.some(target => target.name === relation.target)));
    ordered.push(pending.splice(next < 0 ? 0 : next, 1)[0]);
  }
  return ordered;
}

export async function seedDatabase(connection: OrmConnection, models: Model[], seed: UseCaseConfig['seed']) {
  const warnings: string[] = [];
  const manual = seed.mode === 'manual' ? asObject(JSON.parse(seed.source), 'Seed data') : undefined;
  if (manual) {
    for (const [name, records] of Object.entries(manual)) {
      if (!models.some(model => model.name === name)) throw new Error(`Seed data refers to unknown model ${name}.`);
      if (!Array.isArray(records)) throw new Error(`Seeds for ${name} must be an array of records.`);
    }
  }

  return transaction(connection, async () => {
    if (manual) await connection.query('PRAGMA defer_foreign_keys = ON');
    const stored = new Map<string, RecordData[]>();
    const user = models.find(model => model.name === 'User');
    if (user) stored.set('User', (await connection.query(
      `SELECT ${selectFields(user)} FROM ${quote(user.table)}`)).map(row => fromSql(user, row)));
    for (const model of dependencyOrder(models)) {
      const records = manual ? (Object.hasOwn(manual, model.name) ? manual[model.name] as unknown[] : []) : [1, 2, 3];
      if (!model.operations.includes('create')) {
        if (manual && records.length) throw new Error(`Cannot seed ${model.name}. ${model.reason}`);
        continue;
      }
      const seeded: RecordData[] = [];
      stored.set(model.name, seeded);
      for (const [index, raw] of records.entries()) {
        const label = `Seed ${model.name} record ${index + 1}`;
        if (!manual) await connection.query('SAVEPOINT generated_seed');
        try {
          const values = manual ? asObject(raw, label) : generatedRecord(model, index + 1, stored);
          seeded.push(await insertRecord(connection, model, values));
        } catch (error) {
          const reason = `${label}. ${error instanceof Error ? error.message : String(error)}`;
          if (manual) throw new Error(reason, { cause: error });
          await connection.query('ROLLBACK TO generated_seed');
          warnings.push(reason);
        }
        if (!manual) await connection.query('RELEASE generated_seed');
      }
    }
    const violations = await connection.query('PRAGMA foreign_key_check');
    if (violations.length) {
      const problem = violations[0];
      const model = models.find(model => model.table === problem.table);
      throw new Error(`Seed ${model?.name ?? problem.table} row ${problem.rowid ?? 'with a composite key'} references a missing ${problem.parent} record.`);
    }
    return warnings;
  });
}
