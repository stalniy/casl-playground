import type { EntityTypeMetadata } from "../../app/domain.ts";

export function recordTitle(
  entity: EntityTypeMetadata,
  row: Record<string, unknown>,
  canRead: (field: string) => boolean = () => true,
) {
  for (const field of ["name", "title", "summary", "description"]) {
    if (!canRead(field)) continue;
    const value = row[field];
    if (typeof value !== "string" || !value.trim()) continue;
    const title = value.trim();
    return field === "summary" || field === "description" ? title.slice(0, 20) + (title.length > 20 ? "…" : "") : title;
  }
  const fields = entity.key.filter(canRead);
  return fields.length ? `${entity.name} ${fields.map(field => `${field}=${String(row[field])}`).join(", ")}` : entity.name;
}
