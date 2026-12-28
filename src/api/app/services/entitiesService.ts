import type { AnyAbility } from "@casl/ability";
import { failure, success } from "../../domain/result";
import type { Action, EntityType, SaveEntityInstruction, Row } from "../../../app/domain";
import { ruleTarget } from "../../../app/inspectAbility";
import type { EntityRepository } from "../../infra/repositories/EntityRepository";
import type { traceAuthorization } from "../traceAuthorization";

import { hasRecordKey, type EntitySchema } from "../../domain/EntitySchema";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "../../infra/db/invalidDatabaseInput";
import { collectSaveEntityInstructionPaths } from "../../domain/collectSaveEntityInstructionPaths";

export function entitiesService(
  entityRepository: EntityRepository,
  entitySchema: EntitySchema,
  ability: AnyAbility,
  auth: ReturnType<typeof traceAuthorization>,
) {
  function hasRelationalConditions(action: Action, entity: EntityType) {
    const target = ruleTarget(auth.scenario, action, entity.name);
    return ability.rulesFor(target.action, target.type).some(rule =>
      JSON.stringify(rule.conditions)?.includes("\"$elemMatch\":"));
  }

  function check(action: Action, entity: EntityType, row?: Row) {
    return auth.check(ability, action, entity.name, row);
  }

  function fieldPermissions(
    action: Action,
    entity: EntityType,
    paths = entitySchema.getFieldPaths(entity),
  ) {
    const predicate = auth.accessibleBy(ability, action);
    const allowed = predicate.ofType(entity.name);
    const target = ruleTarget(auth.scenario, action, entity.name);
    const fieldRules = auth.scenario === "claims"
      ? []
      : ability.possibleRulesFor(target.action, target.type).filter(rule => rule.fields);
    const affectedPaths = paths.filter(field =>
      fieldRules.some(rule => rule.matchesField(field)));
    const groups = new Map<string, string[]>();
    for (const field of affectedPaths) {
      const key = ability.rulesFor(target.action, target.type, field)
        .map(rule => rule.priority).join(",");
      const group = groups.get(key);
      if (group) group.push(field);
      else groups.set(key, [field]);
    }
    return {
      allowed,
      defaultFieldAllowed: fieldRules.some(rule => !rule.inverted)
        ? predicate.ofType(entity.name, { defaultFieldOnly: true })
        : allowed,
      fieldGroups: [...groups.values()].map(fields => ({
        fields,
        predicate: predicate.ofType(entity.name, { field: fields[0] }),
      })),
    };
  }

  function savePermissions(action: "create" | "update", entity: EntityType, draft: SaveEntityInstruction) {
    const target = ruleTarget(auth.scenario, action, entity.name);
    const hasFieldRestrictions = auth.scenario !== "claims"
      && ability.possibleRulesFor(target.action, target.type).some(rule => rule.fields);
    if (!hasFieldRestrictions) {
      return { where: auth.accessibleBy(ability, action).ofType(entity.name), fieldPredicates: [] };
    }
    const paths = collectSaveEntityInstructionPaths(draft);
    const { allowed, defaultFieldAllowed, fieldGroups } = fieldPermissions(action, entity, paths);
    const fieldPredicates = fieldGroups.map(group => group.predicate);
    const scopedPaths = new Set(fieldGroups.flatMap(group => group.fields));
    if (defaultFieldAllowed !== allowed
      && paths.some(path => !scopedPaths.has(path))) {
      fieldPredicates.push(defaultFieldAllowed);
    }
    return { where: allowed, fieldPredicates };
  }

  function permissions(entity: EntityType) {
    return {
      read: fieldPermissions("read", entity),
      update: fieldPermissions("update", entity, entitySchema.getFieldPaths(entity, true)),
      delete: { allowed: auth.accessibleBy(ability, "delete").ofType(entity.name) },
    };
  }

  function aggregateRoot(name: string) {
    const entity = entitySchema.getEntityType(name);
    if (!entity) return failure("invalid", "Unknown entity.");
    if (entitySchema.isEmbeddedEntity(entity.name))
      return failure("invalid", "Embedded records must be accessed through their aggregate root.");
    return success(entity);
  }

  return {
    async list(name: string, filters: Record<string, string[]> = {}) {
      const entity = aggregateRoot(name);
      if (!entity.ok) return entity;
      const entityType = entity.value;
      const columnFilters: [string, string[]][] = [];
      for (const [field, values] of Object.entries(filters)) {
        if (field === "key" && entityType.key.length !== 1) {
          return failure("invalid", "Filter composite keys by their individual columns.");
        }
        const column = field === "key" ? entityType.key[0] : field;
        if (!entityType.columns.some(item => item.name === column)) {
          return failure("invalid", `Unknown filter column: ${column}.`);
        }
        columnFilters.push([column, values]);
      }
      return success(await entityRepository.list(
        entityType,
        auth.accessibleBy(ability, "read").ofType(entityType.name),
        permissions(entityType),
        columnFilters,
      ));
    },

    async get(name: string, key: Row) {
      const entity = aggregateRoot(name);
      if (!entity.ok) return entity;
      const entityType = entity.value;
      if (!check("read", entityType)) {
        return failure("denied", "Read denied.");
      }

      if (!hasRecordKey(entityType, key)) return failure("invalid", "Missing record key.");
      const row = await entityRepository.find(
        entityType,
        key,
        auth.accessibleBy(ability, "read").ofType(entityType.name),
        permissions(entityType),
      );
      if (!row) return failure("denied", "Read denied.");
      return success(row);
    },

    async delete(name: string, key: Row, actorId: string) {
      const entity = aggregateRoot(name);
      if (!entity.ok) return entity;
      const entityType = entity.value;
      if (entityType.table === "users" && key.id != null && String(key.id) === actorId) {
        return failure("invalid", "Cannot delete the acting user.");
      }

      if (!check("delete", entityType)) {
        return failure("denied", "Delete denied.");
      }

      if (!hasRecordKey(entityType, key)) return failure("invalid", "Missing record key.");
      if (!hasRelationalConditions("delete", entityType)) {
        const row = await entityRepository.find(entityType, key);
        if (!row) return failure("not-found", "Record not found.");
        if (!check("delete", entityType, row))
          return failure("denied", "Delete denied.");
      }

      try {
        const isRemoved = await entityRepository.remove(
          entityType,
          key,
          auth.accessibleBy(ability, "delete").ofType(entityType.name),
        );
        if (!isRemoved) return failure("denied", "Delete denied.");
        return success(undefined);
      }
      catch (error) {
        return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.foreignKeyViolation);
      }
    },

    async save(name: string, saveInstruction: SaveEntityInstruction) {
      const entity = aggregateRoot(name);
      if (!entity.ok) return entity;
      const entityType = entity.value;
      const action = saveInstruction.action;
      const denied = () => failure("denied", action === "create" ? "Create denied." : "Update denied.");
      if (!check(action, entityType)) return denied();
      const { where, fieldPredicates } = savePermissions(action, entityType, saveInstruction);
      const saved = action === "create"
        ? await entityRepository.createAggregateRoot(
            entityType,
            saveInstruction,
            where,
            fieldPredicates,
          )
        : await entityRepository.updateAggregateRoot(
            entityType,
            saveInstruction,
            where,
            fieldPredicates,
          );
      return !saved.ok && saved.error.kind === "denied" ? denied() : saved;
    },
  };
}
