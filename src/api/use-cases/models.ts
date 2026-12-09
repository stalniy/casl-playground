import type { Database, SqlValue } from 'sql.js';
import type { Mapping } from './orms';
import { quote, rows } from './sqlite';
import type { Field, Model, RecordData } from '../../app/use-case/types';

interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
  hidden: number;
}

interface ForeignKey {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string | null;
}

function fieldType(value: string): Field['type'] {
  const type = value.toUpperCase();
  if (type.includes('INT') && type !== 'TINYINT(1)') return 'integer';
  if (/BOOL|TINYINT\(1\)/.test(type)) return 'boolean';
  if (/CHAR|CLOB|TEXT|DATE|TIME/.test(type)) return 'text';
  if (type.includes('JSON')) return 'json';
  if (type.includes('BLOB')) return 'blob';
  if (/REAL|FLOA|DOUB|DECIMAL|NUMERIC/.test(type)) return 'number';
  return 'any';
}

function physicalKey(columns: ColumnInfo[]) {
  return columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk).map(column => column.name);
}

export const snapshotTable = '__casl_playground_use_case';

export function describeModels(db: Database, mappings: Mapping[]): Model[] {
  const tables = rows<{ name: string; type: string; wr: number }>(db, "SELECT name, type, wr FROM pragma_table_list WHERE schema = 'main'");
  const byMapping = new Map<string, { model: Model; columns: ColumnInfo[]; mapping: Mapping }>();
  for (const mapping of mappings) {
    if (!mapping.name.trim() || mapping.name === 'all' || mapping.table === snapshotTable) {
      throw new Error(`The model name or mapped table for “${mapping.name}” is reserved or empty.`);
    }
    const table = tables.find(item => item.name === mapping.table && ['table', 'view', 'virtual'].includes(item.type));
    if (!table || table.name.startsWith('sqlite_')) {
      throw new Error(`Model ${mapping.name} maps to missing table or view ${mapping.table}.`);
    }
    const columns = rows<ColumnInfo>(db, 'SELECT * FROM pragma_table_xinfo(?)', [table.name]);
    const pk = physicalKey(columns);
    const indexes = rows<{ name: string; unique: number; partial: number; origin: string }>(
      db, 'SELECT * FROM pragma_index_list(?)', [table.name],
    );
    const rowid = !table.wr && pk.length === 1 && !indexes.some(index => index.origin === 'pk')
      && columns.find(column => column.name === pk[0])?.type.toUpperCase() === 'INTEGER';
    const nameFor = new Map(Object.entries(mapping.fields ?? {}).map(([name, column]) => [column, name]));
    for (const [field, column] of Object.entries(mapping.fields ?? {})) {
      if (!columns.some(candidate => candidate.name === column)) throw new Error(`Model ${mapping.name}.${field} maps to missing column ${column}.`);
    }
    const fields = columns.filter(column => column.hidden !== 1 && (!mapping.fields || nameFor.has(column.name))).map(column => ({
      name: nameFor.get(column.name) ?? column.name,
      column: column.name, primary: column.pk,
      type: mapping.types?.[nameFor.get(column.name) ?? column.name] ?? fieldType(column.type),
      nullable: !(column.notnull || (column.pk && (rowid || table.wr))),
      generated: column.hidden > 1, defaulted: column.dflt_value !== null || (rowid && column.pk === 1),
    }));
    const candidate = mapping.key ?? pk;
    const matchesKey = (key: string[]) => key.length === candidate.length && candidate.every(column => key.includes(column));
    const unique = matchesKey(pk) || indexes.some(index => index.unique && !index.partial &&
      matchesKey(rows<{ name: string }>(db, 'SELECT name FROM pragma_index_info(?) ORDER BY seqno', [index.name]).map(row => row.name)));
    const key = unique || table.type === 'view'
      ? candidate.map(column => fields.find(field => field.column === column)?.name)
      : [];
    const identity = key.every((field): field is string => field !== undefined) ? key : [];
    const operations: Model['operations'] = ['read'];
    let reason: string | undefined;
    if (table.type === 'view') reason = 'This SQLite view is read-only in the generated app.';
    else if (table.type === 'virtual') reason = 'This SQLite virtual table supports listing records.';
    else {
      operations.push('create');
      if (identity.length) operations.push('update', 'delete');
      else reason = 'This model has no unambiguous record identifier. Viewing, editing, and deleting individual records are unavailable.';
    }

    byMapping.set(mapping.name, { columns, mapping, model: {
      name: mapping.name, table: table.name, fields, key: identity, operations, reason, relations: [],
    } });
  }
  for (const { model, mapping } of byMapping.values()) {
    const keys = rows<ForeignKey>(db, 'SELECT * FROM pragma_foreign_key_list(?) ORDER BY id, seq', [model.table]);
    for (const foreignKey of new Set(keys.map(key => key.id))) {
      const group = keys.filter(key => key.id === foreignKey);
      const targets = Array.from(byMapping.values()).filter(candidate => candidate.model.table === group[0].table);
      if (targets.length > 1) throw new Error(`Foreign key ${model.table}(${group.map(key => key.from).join(', ')}) has multiple models for ${group[0].table}.`);
      const target = targets[0];
      if (!target) throw new Error(`Foreign key ${model.table}(${group.map(key => key.from).join(', ')}) targets ${group[0].table}, which has no exposed model.`);
      const fields = group.map(key => model.fields.find(field => field.column === key.from)?.name);
      const targetPrimary = physicalKey(target.columns);
      const targetFields = group.map(key => target.model.fields.find(field =>
        field.column === (key.to ?? targetPrimary[key.seq]))?.name);
      if (!fields.every((field): field is string => field !== undefined) ||
          !targetFields.every((field): field is string => field !== undefined)) {
        throw new Error(`Foreign key ${model.table}(${group.map(key => key.from).join(', ')}) cannot be mapped to exposed fields on ${target.model.name}.`);
      }
      if (new Set(fields).size !== fields.length || new Set(targetFields).size !== targetFields.length) {
        throw new Error(`Foreign key ${model.table}(${group.map(key => key.from).join(', ')}) has ambiguous join fields.`);
      }
      const inferredName = fields.length === 1 ? fields[0].replace(/(?:Id|_id)$/, '') : fields.join(', ');
      let name = mapping.relationNames?.[group[0].from] ?? inferredName;
      if (model.fields.some(field => field.name === name)) name = `${name} relation`;
      if (model.relations.some(relation => relation.name === name)) name = `${name} (${foreignKey})`;
      model.relations.push({ name, target: target.model.name, fields, targetFields, cardinality: 'one',
        nullable: fields.some(name => model.fields.find(field => field.name === name)!.nullable) });
    }
  }
  // SQLite foreign keys also describe the inverse side of a relation. Expose it
  // for policy conditions, even when the ORM does not declare an inverse property.
  for (const { model } of byMapping.values()) {
    for (const relation of model.relations.filter(item => item.cardinality === 'one')) {
      const target = byMapping.get(relation.target)!.model;
      const base = model.name.startsWith(target.name) && model.name.length > target.name.length
        ? model.name.slice(target.name.length) : model.name;
      const name = base[0].toLowerCase() + base.slice(1) + 's';
      let inverse = name;
      if (target.relations.some(item => item.name === inverse) || target.fields.some(field => field.name === inverse)) {
        inverse = `${name} by ${relation.name}`;
      }
      let suffix = 2;
      while (target.relations.some(item => item.name === inverse) || target.fields.some(field => field.name === inverse)) {
        inverse = `${name} by ${relation.name} ${suffix++}`;
      }
      target.relations.push({ name: inverse, target: model.name, fields: relation.targetFields,
        targetFields: relation.fields, cardinality: 'many', nullable: false });
    }
  }
  return Array.from(byMapping.values(), entry => entry.model);
}

export function asObject(value: unknown, label: string): RecordData {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as RecordData;
}

export function toSql(field: Field, value: unknown): SqlValue {
  const invalid = () => new Error(`${field.name} must be ${field.type === 'blob' ? 'an array of bytes' : field.type}.`);
  if (value === null) {
    if (!field.nullable) throw new Error(`${field.name} is required.`);
    return null;
  }
  switch (field.type) {
    case 'integer':
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw invalid();
      return value;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid();
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') throw invalid();
      return value ? 1 : 0;
    case 'text':
      if (typeof value !== 'string') throw invalid();
      return value;
    case 'blob':
      if (!Array.isArray(value) || value.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) throw invalid();
      return new Uint8Array(value);
    case 'json':
      return JSON.stringify(value);
    case 'any':
      if (typeof value === 'string' || typeof value === 'number') return value;
      if (typeof value === 'boolean') return Number(value);
      if (Array.isArray(value) && value.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) return new Uint8Array(value);
      throw new Error(`${field.name} must be a SQLite scalar (text, number, boolean, null, or bytes).`);
  }
}

export function fromSql(model: Model, row: RecordData): RecordData {
  return Object.fromEntries(model.fields.map(field => {
    const raw = row[field.name];
    let value = raw;
    if (raw instanceof Uint8Array) value = Array.from(raw);
    else if (raw !== null && field.type === 'boolean') value = !!raw;
    else if (typeof raw === 'string' && field.type === 'json') {
      try { value = JSON.parse(raw); } catch { /* SQLite can also contain plain text in a JSON column. */ }
    }
    return [field.name, value];
  }));
}

export function selectFields(model: Model) {
  return model.fields.map(field => `${quote(field.column)} AS ${quote(field.name)}`).join(', ');
}
