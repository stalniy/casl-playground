import type { AnyAbility } from "@casl/ability";
import { HTTPException } from "hono/http-exception";
import type { Action, EntityType, SaveEntityInstruction, Row } from "../../app/domain";
import { ruleTarget } from "../../auth/enforcement";
import { AggregateRootUnavailableError, type EntityRepository } from "../repositories/entity-repository";
import type { traceAuthorization } from "./authorization";

import type { EntitySchema } from "../domain/entity-schema";
import { collectDraftFields } from "./utils";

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

  function permissions(entity: EntityType, paths = entitySchema.getFieldPaths(entity)) {
    return {
      read: fieldPermissions("read", entity, paths),
      update: fieldPermissions("update", entity, paths),
      delete: { allowed: auth.accessibleBy(ability, "delete").ofType(entity.name) },
    };
  }

  function aggregateRoot(name: string) {
    const entity = entitySchema.getEntityTypeOrThrow(name);
    if (entitySchema.isEmbeddedEntity(entity.name))
      throw new HTTPException(400, { message: "Embedded records must be accessed through their aggregate root." });
    return entity;
  }

  return {
    async list(name: string, filters: Record<string, string[]> = {}) {
      const entityType = aggregateRoot(name);

      const columnFilters = Object.entries(filters).map(([field, values]): [string, string[]] => {
        if (field === "key" && entityType.key.length !== 1) {
          throw new HTTPException(400, { message: "Filter composite keys by their individual columns." });
        }
        const column = field === "key" ? entityType.key[0] : field;
        if (!entityType.columns.some(item => item.name === column)) {
          throw new HTTPException(400, { message: `Unknown filter column: ${column}.` });
        }
        return [column, values];
      });
      return entityRepository.list(
        entityType,
        auth.accessibleBy(ability, "read").ofType(entityType.name),
        permissions(entityType),
        columnFilters,
      );
    },

    async get(name: string, key: Row) {
      const entityType = aggregateRoot(name);

      if (!check("read", entityType)) {
        throw new HTTPException(403, { message: "Read denied." });
      }

      const row = await entityRepository.find(
        entityType,
        key,
        auth.accessibleBy(ability, "read").ofType(entityType.name),
        permissions(entityType),
      );
      if (!row) throw new HTTPException(403, { message: "Read denied." });
      return row;
    },

    async delete(name: string, key: Row, actorId: string) {
      const entityType = aggregateRoot(name);

      if (entityType.table === "users" && key.id != null && String(key.id) === actorId) {
        throw new HTTPException(400, { message: "Cannot delete the acting user." });
      }

      if (!check("delete", entityType)) {
        throw new HTTPException(403, { message: "Delete denied." });
      }

      if (!hasRelationalConditions("delete", entityType)) {
        const row = await entityRepository.find(entityType, key);
        if (!row) throw new HTTPException(404, { message: "Record not found." });
        if (!check("delete", entityType, row))
          throw new HTTPException(403, { message: "Delete denied." });
      }

      const isRemoved = await entityRepository.remove(entityType, key, auth.accessibleBy(ability, "delete").ofType(entityType.name));
      if (!isRemoved) {
        throw new HTTPException(403, { message: "Delete denied." });
      }
    },

    async save(name: string, saveInstruction: SaveEntityInstruction) {
      const entityType = aggregateRoot(name);

      try {
        switch (saveInstruction.action) {
          case "create": {
            if (!check("create", entityType)) {
              throw new HTTPException(403, { message: "Create denied." });
            }
            const target = ruleTarget(auth.scenario, "create", entityType.name);
            const hasFieldRestrictions = auth.scenario !== "claims"
              && ability.possibleRulesFor(target.action, target.type).some(rule => rule.fields);
            const paths = [...new Set(collectDraftFields(saveInstruction).map(({ path }) => path))];
            const createPermissions = hasFieldRestrictions
              ? fieldPermissions("create", entityType, paths)
              : undefined;
            const where = createPermissions?.allowed
              ?? auth.accessibleBy(ability, "create").ofType(entityType.name);
            const groups = createPermissions?.fieldGroups ?? [];
            const fieldPredicates = groups.map(group => group.predicate);
            const scopedPaths = new Set(groups.flatMap(group => group.fields));
            if (createPermissions && createPermissions.defaultFieldAllowed !== where
              && paths.some(path => !scopedPaths.has(path))) {
              fieldPredicates.push(createPermissions.defaultFieldAllowed);
            }
            return await entityRepository.createAggregateRoot(
              entityType,
              saveInstruction,
              where,
              fieldPredicates,
            );
          }
          case "update": {
            if (!check("update", entityType)) {
              throw new HTTPException(403, { message: "Update denied." });
            }
            const where = auth.accessibleBy(ability, "update").ofType(entityType.name);
            const target = ruleTarget(auth.scenario, "update", entityType.name);
            const hasFieldRestrictions = ability.possibleRulesFor(target.action, target.type)
              .some(rule => rule.fields);
            let updateInstruction = saveInstruction;
            if ((updateInstruction.data || updateInstruction.children) && hasFieldRestrictions) {
              updateInstruction = structuredClone(updateInstruction);
              const fields = collectDraftFields(updateInstruction);
              const allFieldPaths = [...new Set(fields.map(({ path }) => path))];
              const entity = await entityRepository.find(
                entityType,
                updateInstruction.key,
                where,
                permissions(entityType, allFieldPaths),
              );
              const update = entity?.$permissions?.update;
              if (!update?.allowed) throw new AggregateRootUnavailableError(entityType);

              for (const { fieldOwnerEntity, field, path } of fields) {
                const allowed = Object.hasOwn(update.fields, path)
                  ? update.fields[path]
                  : update.defaultFieldAllowed;
                if (!allowed) delete fieldOwnerEntity[field];
              }
            }
            return await entityRepository.updateAggregateRoot(
              entityType,
              updateInstruction,
              where,
            );
          }
          default:
            throw new Error("Unexpected save action.");
        }
      }
      catch (error) {
        if (error instanceof AggregateRootUnavailableError) {
          throw new HTTPException(403, {
            message: saveInstruction.action === "create" ? "Create denied." : "Update denied.",
          });
        }
        if (error instanceof HTTPException) throw error;
        throw new HTTPException(400, {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },

  };
}
