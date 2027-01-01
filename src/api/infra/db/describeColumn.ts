import type { Column, ColumnType } from "../../../app/domain.ts";
import type { LoadedColumn } from "../../domain/EntitySchema.ts";

export type PostgresColumn = Omit<Column, "type"> & {
  storageDataType: string;
  enumValues: string[] | null;
  isGenAsisGenAsIdentityAlways: boolean;
};

export function describeColumn(
  { enumValues, ...column }: PostgresColumn,
  checks: string[],
): LoadedColumn {
  const field = column.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?:\\b${field}\\b|"${field}")\\s*=\\s*ANY\\s*\\(ARRAY\\[`, "i");
  const check = checks.find(check => pattern.test(check));
  const choices = check?.match(/ARRAY\[(.*?)\]/i)?.[1].matchAll(/'((?:[^']|'')*)'/g);
  return {
    ...column,
    type: resolveColumnType(column.storageDataType.toLowerCase(), enumValues),
    seedChoices: choices && [...choices].map(match => match[1].replaceAll("''", "'")),
  };
}

function resolveColumnType(type: string, enumValues: string[] | null): ColumnType {
  if (type.endsWith("[]")) {
    return { kind: "array", element: resolveColumnType(type.slice(0, -2), enumValues) };
  }
  if (enumValues) return { kind: "enum", values: enumValues };
  if (/^(smallint|int2|smallserial)$/.test(type)) return { kind: "integer", bits: 16 };
  if (/^(integer|int|int4|serial)$/.test(type)) return { kind: "integer", bits: 32 };
  if (/^(bigint|int8|bigserial)$/.test(type)) return { kind: "integer", bits: 64 };
  if (/^(numeric|decimal)(?:\(|$)/.test(type)) {
    const precision = type.match(/\((\d+)(?:,\s*(\d+))?\)/);
    return precision
      ? { kind: "decimal", precision: Number(precision[1]), scale: Number(precision[2] ?? 0) }
      : { kind: "decimal" };
  }
  if (/^(real|double precision|float[48]?)$/.test(type)) return { kind: "float" };
  if (/^bool(?:ean)?$/.test(type)) return { kind: "boolean" };
  if (/^jsonb?$/.test(type)) return { kind: "json" };
  if (type === "uuid") return { kind: "uuid" };
  if (type === "date") return { kind: "date" };
  if (/^timestamp(?:\(|\s|$)/.test(type)) return { kind: "timestamp" };
  if (/^time(?:\(|\s|$)/.test(type)) return { kind: "time" };
  if (type === "bytea") return { kind: "binary" };
  if (type === "inet") return { kind: "ipAddress" };
  if (type === "cidr") return { kind: "ipNetwork" };
  if (type === "macaddr") return { kind: "macAddress" };
  if (/^interval(?:\(|\s|$)/.test(type)) return { kind: "duration" };
  if (type === "money") return { kind: "currency" };
  if (/^bit(?:\(|\s|$)/.test(type)) {
    return { kind: "bits", length: Number(type.match(/\((\d+)\)/)?.[1] ?? 1) };
  }
  const length = type.match(/^(?:character varying|varchar|character|char)\((\d+)\)$/);
  return length ? { kind: "text", length: Number(length[1]) } : { kind: "text" };
}
