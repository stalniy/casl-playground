import { seed } from '../../scenarios/seed';

export const ormNames = {
  drizzle: 'Drizzle ORM',
  typeorm: 'TypeORM',
  mikro: 'MikroORM',
  sequelize: 'Sequelize',
  objection: 'Objection.js',
} as const;

export type Orm = keyof typeof ormNames;
export type CrudAction = 'read' | 'create' | 'update' | 'delete';
export type RecordData = Record<string, unknown>;

export const useCaseIdentities = seed.identities;

export interface UseCaseConfig {
  name: string;
  orm: Orm;
  source: string;
  seed: { mode: 'generated' | 'manual'; source: string };
}

export interface Field {
  name: string;
  column: string;
  type: 'integer' | 'number' | 'boolean' | 'text' | 'blob' | 'json' | 'any';
  nullable: boolean;
  primary: number;
  generated: boolean;
  defaulted: boolean;
}

export interface Relation {
  name: string;
  target: string;
  fields: string[];
  targetFields: string[];
  cardinality?: 'one' | 'many';
  nullable?: boolean;
}

export interface Model {
  name: string;
  table: string;
  fields: Field[];
  key: string[];
  relations: Relation[];
  operations: CrudAction[];
  reason?: string;
}

export interface UseCase {
  id: string;
  config: UseCaseConfig;
  models: Model[];
  policy: string;
  warnings: string[];
  revision: string;
  relationshipApproach?: 'denormalized' | 'sql';
}

export function recordsPath(id: string, model: string) {
  return `/use-cases/${id}/records/${encodeURIComponent(model)}`;
}

export function recordPath(id: string, model: Model, row: RecordData) {
  const identity = Object.fromEntries(model.key.map(key => [key, row[key]]));
  return `${recordsPath(id, model.name)}/${encodeURIComponent(JSON.stringify(identity))}`;
}
