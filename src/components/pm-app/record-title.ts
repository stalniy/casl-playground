import type { EntityType } from "../../app/domain";

export function recordTitle(entity: EntityType, row: Record<string, unknown>) {
  for (const field of ["name", "title", "summary", "description"]) {
    const value = row[field];
    if (typeof value !== "string" || !value.trim()) continue;
    const title = value.trim();
    return field === "summary" || field === "description" ? title.slice(0, 20) + (title.length > 20 ? "…" : "") : title;
  }
  const fields = entity.key;
  return `${entity.name} ${fields.map(field => `${field}=${String(row[field])}`).join(", ")}`;
}
