export type ColumnType =
  | { kind: "array"; element: ColumnType }
  | { kind: "enum"; values: string[] }
  | { kind: "integer"; bits: 16 | 32 | 64 }
  | { kind: "decimal"; precision?: number; scale?: number }
  | { kind: "float" | "boolean" | "json" | "uuid" | "date" | "timestamp" | "time" }
  | { kind: "binary" | "ipAddress" | "ipNetwork" | "macAddress" | "duration" | "currency" }
  | { kind: "bits"; length: number }
  | { kind: "text"; length?: number };

export interface ColumnDetails {
  type: ColumnType;
  seedChoices?: string[];
}
