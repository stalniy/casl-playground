import type { AnyAbility, RawRuleOf } from "@casl/ability";

export type ResourceType = string;
export type Action = "read" | "create" | "update" | "delete" | "manage";
export type ScenarioId = "claims" | "actions" | "rbac" | "abac" | "rebac";

export interface Scenario {
  id: ScenarioId;
  label: string;
  description: string;
  abilitySource: string;
}

export interface Identity {
  id: string;
  name: string;
  role: string;
  tenantId: string;
}

export interface UserDirectory {
  users: Identity[];
  tenants: string[];
}

export interface AbilityDefinition {
  source: string;
  isDefault: boolean;
  rules: RawRuleOf<AnyAbility>[];
  rulesEvaluationError?: string;
}

export type ColumnType =
  | { kind: "array"; element: ColumnType }
  | { kind: "enum"; values: string[] }
  | { kind: "integer"; bits: 16 | 32 | 64 }
  | { kind: "decimal"; precision?: number; scale?: number }
  | { kind: "float" | "boolean" | "json" | "uuid" | "date" | "timestamp" | "time" }
  | { kind: "binary" | "ipAddress" | "ipNetwork" | "macAddress" | "duration" | "currency" }
  | { kind: "bits"; length: number }
  | { kind: "text"; length?: number };

export interface Column {
  name: string;
  type: ColumnType;
  notNull: boolean;
  primaryKey: number;
  defaultValue: string | null;
}
export interface ForeignKey {
  id: number;
  name: string;
  columns: string[];
  target: string;
  targetSchema: string;
  targetColumns: string[];
  unique: boolean;
}
export interface Embedding {
  field: string;
  entityTypeName: string;
  table: string;
  foreignKeys: [number];
}
export interface FieldBinding {
  column: string;
  userField: keyof Identity;
}
export interface EntityTypeMetadata {
  name: string;
  table: string;
  columns: Column[];
  key: string[];
  unique?: string[][];
  checks?: string[];
  foreignKeys: ForeignKey[];
  comment?: string | null;
  embeddings?: Embedding[];
  bindings?: FieldBinding[];
}
export interface EntitySchema {
  entities: EntityTypeMetadata[];
  rootEntityTypes: EntityTypeMetadata[];
}

export type Value = string | number | boolean | null | Value[] | { [key: string]: Value };
export type Row = Record<string, Value>;

interface BaseSaveEntityInstruction {
  data?: Row;
  children?: { field: string; foreignKey: number; operations: EmbeddedEntitySaveInstruction[] }[];
}

export interface CreateEntityInstruction extends BaseSaveEntityInstruction {
  action: "create";
}

export interface UpdateEntityInstruction extends BaseSaveEntityInstruction {
  action: "update";
  key: Row;
}

export type SaveEntityInstruction = CreateEntityInstruction | UpdateEntityInstruction;
export type EmbeddedEntitySaveInstruction = SaveEntityInstruction | { action: "delete"; key: Row };
