import { invalidInput } from "./errors.ts";
import type { EmbeddedEntitySaveInstruction, SaveEntityInstruction } from "../../app/domain.ts";
import type { EntityType } from "./EntitySchema.ts";
import { failure, success, type ResultError, type Result } from "./result.ts";

export function resolveEmbeddedOperations(
  entityType: EntityType,
  draft: SaveEntityInstruction,
) {
  const operations = [];
  for (const { field, foreignKey, operations: childOperations } of draft.children ?? []) {
    const embeddedType = entityType.findEmbeddedType(field, foreignKey);
    if (!embeddedType) {
      return failure(invalidInput({
        code: "unknown_embedding",
        entity: entityType.name,
        field,
        foreignKey,
        message: `Invalid embedding for field ${field} with foreign key ${foreignKey} on ${entityType.name}.`,
      }));
    }
    operations.push({ embeddedType, operations: childOperations });
  }
  return success(operations);
}

type SaveInstructionError =
  | ResultError<ReturnType<EntityType["validateSaveInstruction"]>>
  | ResultError<ReturnType<typeof resolveEmbeddedOperations>>
  | ReturnType<typeof invalidInput<{ code: "non_create_child_under_create"; message: string }>>;

export function validateSaveEntityInstruction(
  entityType: EntityType,
  draft: EmbeddedEntitySaveInstruction,
): Result<void, SaveInstructionError> {
  const record = entityType.validateSaveInstruction(draft);
  if (!record.ok || draft.action === "delete") return record;
  const children = resolveEmbeddedOperations(entityType, draft);
  if (!children.ok) return children;
  for (const { embeddedType, operations } of children.value) {
    for (const operation of operations) {
      if (draft.action === "create" && operation.action !== "create") {
        return failure(invalidInput({
          code: "non_create_child_under_create",
          message: "New records can only contain new embedded records.",
        }));
      }
      const validation = validateSaveEntityInstruction(embeddedType.type, operation);
      if (!validation.ok) return validation;
    }
  }
  return success(undefined);
}
