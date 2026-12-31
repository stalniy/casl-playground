import type { Row } from "../../app/domain.ts";
import type { Entity, EntityType } from "../domain/EntitySchema.ts";
import type { RowWithPermissions } from "../infra/repositories/EntityRepository.ts";

export function projectReadableEntity(
  { type, props }: Entity<RowWithPermissions>,
): Entity<RowWithPermissions> {
  const permissions = props.$permissions;
  const read = permissions?.read;
  const canReadField = (field: string) => !!read?.allowed && (Object.hasOwn(read.fields, field)
    ? read.fields[field]
    : read.defaultFieldAllowed);
  const paths = type.fieldPaths().filter(canReadField);

  function project(record: Row, entityType: EntityType, prefix = ""): Row {
    const fields = entityType.pickEntityFields(record)
      .filter(field => canReadField(`${prefix}${field}`))
      .map(field => [field, record[field]]);
    const result: Row = Object.fromEntries(fields);
    for (const { field, type: childType } of entityType.getEmbeddedTypes()) {
      const nestedPrefix = `${prefix}${field}.`;
      const value = record[field];
      if (typeof value !== "object" || !paths.some(path => path.startsWith(nestedPrefix))) continue;
      result[field] = Array.isArray(value)
        ? (value as Row[]).map(child => project(child, childType, nestedPrefix))
        : value && project(value, childType, nestedPrefix);
    }
    return result;
  }

  const projected: RowWithPermissions = project(props, type);
  projected.$permissions = permissions;
  return { type, props: projected };
}
