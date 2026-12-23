import type { AnyAbility } from "@casl/ability";
import { HTTPException } from "hono/http-exception";
import type { Action, EntityType, RecordDraft, Row } from "../../app/domain";
import { ruleTarget } from "../../auth/enforcement";
import type { EntityRepository } from "../repositories/entity-repository";
import type { traceAuthorization } from "./authorization";

import type { EntitySchema } from "../domain/entity-schema";

export function entitiesService(
  entityRepository: EntityRepository,
  entitySchema: EntitySchema,
  ability: AnyAbility,
  auth: ReturnType<typeof traceAuthorization>,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Reserved for the save implementation.
  actor: string,
) {
  function hasRelationalConditions(action: Action, entity: EntityType) {
    const target = ruleTarget(auth.scenario, action, entity.name);
    return ability.rulesFor(target.action, target.type).some(rule =>
      JSON.stringify(rule.conditions)?.includes("\"$elemMatch\":"));
  }

  function check(action: Action, entity: EntityType, row: Row) {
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
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Save is not implemented yet.
    async save(name: string, draft: RecordDraft) {
      const entityType = aggregateRoot(name);
      throw new Error("Not implemented");
    },

    async list(name: string) {
      const entityType = aggregateRoot(name);
      return entityRepository.list(
        entityType,
        auth.accessibleBy(ability, "read").ofType(entityType.name),
        permissions(entityType.name),
      );
    },

    async get(name: string, key: Row) {
      const entityType = aggregateRoot(name);
      const row = await entityRepository.find(
        entityType,
        key,
        auth.accessibleBy(ability, "read").ofType(entityType.name),
        permissions(entityType.name),
      );
      if (!row) throw new HTTPException(403, { message: "Read denied." });
      return row;
    },

    async delete(name: string, key: Row) {
      const entityType = aggregateRoot(name);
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
  };
}
