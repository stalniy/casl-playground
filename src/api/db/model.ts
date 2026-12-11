export interface Column {
  name: string;
  type: string;
  notNull: boolean;
  primaryKey: number;
  defaultValue: string | null;
  enumValues?: string[];
}
export interface ForeignKey {
  id: number;
  columns: string[];
  target: string;
  targetColumns: string[];
  unique: boolean;
}
export interface ArrayRelation {
  field: string;
  target: string;
  storage: string;
  ownerForeignKey: number;
  targetForeignKey?: number;
}
export interface Entity {
  name: string;
  table: string;
  columns: Column[];
  key: string[];
  unique?: string[][];
  checks?: string[];
  foreignKeys: ForeignKey[];
  arrayRelations?: ArrayRelation[];
}
export interface DataModel {
  entities: Entity[];
}

export type Value = string | number | null;
export type Row = Record<string, Value>;

export const quote = (value: string) => `"${value.replaceAll("\"", "\"\"")}"`;

export function recordKey(entity: Entity, record: Record<string, unknown>) {
  return Object.fromEntries(entity.key.map(field => [field, record[field]]));
}

export function keyId(entity: Entity, record: Record<string, unknown>) {
  return JSON.stringify(entity.key.map(field => record[field]));
}

export const userSql = `CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  role role NOT NULL,
  "tenantId" tenant NOT NULL
);`;
