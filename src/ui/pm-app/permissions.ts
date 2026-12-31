import type { AnyAbility } from "@casl/ability";
import type { EntityTypeMetadata, Row, ScenarioId } from "../../app/domain.ts";
import type { RowWithPermissions } from "../../api/index.ts";
import { inspectAbility } from "../../app/inspectAbility.ts";

export type Can = (
  action: "create" | "read" | "update" | "delete",
  entity: EntityTypeMetadata,
  row?: Row,
  field?: string,
) => boolean;

export function permissionResolver(ability: AnyAbility, scenario: ScenarioId): Can {
  return (action, entity, row, field) => {
    const permissions = (row as RowWithPermissions | undefined)?.$permissions;
    const permission = action === "create" ? undefined : permissions?.[action];
    if (permission !== undefined) {
      if (typeof permission === "boolean") return permission;
      if (field === undefined) return permission.allowed;
      const fieldAllowed = Object.hasOwn(permission.fields, field)
        ? permission.fields[field]
        : permission.defaultFieldAllowed;
      return permission.allowed && fieldAllowed;
    }
    return inspectAbility(ability, scenario, action, entity.name, row, field).allowed;
  };
}

export function readableKey(can: Can, entity: EntityTypeMetadata, row: Row) {
  return entity.key.every(field => row[field] != null && can("read", entity, row, field));
}
