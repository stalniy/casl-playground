import type { AnyAbility } from "@casl/ability";
import { HTTPException } from "hono/http-exception";
import type { Action, EntityType, RecordDraft, Row } from "../../app/domain";
import { ruleTarget } from "../../auth/enforcement";
import { AggregateRootUnavailableError, type EntityRepository } from "../repositories/entity-repository";
import type { traceAuthorization } from "./authorization";

import type { EntitySchema } from "../domain/entity-schema";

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

  const permissions = (name: string) => ({
    update: auth.accessibleBy(ability, "update").ofType(name),
    delete: auth.accessibleBy(ability, "delete").ofType(name),
  });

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
        permissions(entityType.name),
        columnFilters,
      );
    },

    async get(name: string, key: Row) {
      const entityType = aggregateRoot(name);

      if (!check('read', entityType)) {
        throw new HTTPException(403, { message: `Reading ${entityType.name} is defined`});
      }

      const row = await entityRepository.find(
        entityType,
        key,
        auth.accessibleBy(ability, "read").ofType(entityType.name),
        permissions(entityType.name),
      );
      if (!row) throw new HTTPException(403, { message: "Read denied." });
      return row;
    },

    async delete(name: string, key: Row, actorId: string) {
      const entityType = aggregateRoot(name);

      if (entityType.table === "users" && key.id != null && String(key.id) === actorId) {
        throw new HTTPException(400, { message: "Cannot delete the acting user." });
      }

      if (!check('delete', entityType)) {
        throw new HTTPException(403, { message: `Deleting ${entityType.name} is defined`});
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

    async save(name: string, draft: RecordDraft) {
      const entityType = aggregateRoot(name);

      try {
        switch (draft.action) {
          case "create":
            if (!check('create', entityType)) {
              throw new HTTPException(403, { message: `Creating ${entityType.name} is defined`});
            }

            return await entityRepository.createAggregateRoot(
              entityType,
              draft,
              auth.accessibleBy(ability, "create").ofType(entityType.name),
            );
          case "update":
            if (!check('update', entityType)) {
              throw new HTTPException(403, { message: `Updating ${entityType.name} is defined`});
            }
            return await entityRepository.updateAggregateRoot(
              entityType,
              draft,
              auth.accessibleBy(ability, "update").ofType(entityType.name),
            );
          default:
            throw new Error("Unexpected save action.");
        }
      }
      catch (error) {
        if (error instanceof AggregateRootUnavailableError) {
          throw new HTTPException(403, {
            message: draft.action === "create" ? "Create denied." : "Update denied.",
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
