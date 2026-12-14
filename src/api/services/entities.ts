import type { AnyAbility } from "@casl/ability";
import { HTTPException } from "hono/http-exception";
import type { Action, Identity } from "../../app/domain";
import { databaseMutation } from "../db/createDbAdapter";
import type { EntityRepository, RecordPredicate } from "../repositories/entity-repository";
import type { Entity, Row } from "../db/model";
import type { AbilityCheck } from "../trace";
import type { traceAuthorization } from "./authorization";
import { saveEmbedded, type RecordDraft } from "./embedded-save";

export function entityService(
  records: EntityRepository,
  ability: AnyAbility,
  auth: ReturnType<typeof traceAuthorization>,
) {
  const rebac = auth.scenario === "rebac";
  const predicate = (action: Action, entity: Entity): RecordPredicate => (alias, offset) =>
    auth.predicate(ability, action, entity.name, { alias, offset });
  const typeCheck = (action: Action, entity: Entity, purpose?: AbilityCheck["purpose"]) =>
    auth.check(ability, action, entity.name, undefined, undefined, purpose);
  const permit = async (
    action: Action,
    entity: Entity,
    row: Row,
    purpose?: AbilityCheck["purpose"],
  ) => {
    if (!rebac) return auth.check(ability, action, entity.name, row, row, purpose);
    if (!typeCheck(action, entity, purpose)) return false;
    return action === "create" || !!await records.find(entity, row, predicate(action, entity));
  };

  return {
    ...records,
    permit,
    async find(entity: Entity, key: Row, action: Action) {
      if (rebac) {
        if (!typeCheck(action, entity)) return undefined;
        return records.find(entity, key, predicate(action, entity));
      }
      const row = await records.find(entity, key);
      return row && await permit(action, entity, row) ? row : undefined;
    },
    async list(entity: Entity) {
      if (!typeCheck("read", entity)) return [];
      return records.list(entity, predicate("read", entity));
    },
    async permitUpdate(entity: Entity, current: Row, proposed: Row, message: string) {
      const allowed = rebac
        ? typeCheck("update", entity)
        && await records.canUpdate(entity, current, proposed, predicate("update", entity))
        : await permit("update", entity, current) && await permit("update", entity, proposed);
      if (!allowed) throw new HTTPException(403, { message });
    },
    async insert(entity: Entity, data: Row) {
      const row = await records.insert(entity, data);
      if (rebac && !await records.find(entity, row, predicate("create", entity)))
        throw new HTTPException(403, { message: "Create denied." });
      return row;
    },
    async updateRecord(entity: Entity, key: Row, data: Row) {
      if (!rebac) {
        const current = await records.find(entity, key);
        if (!current) throw new HTTPException(400, { message: "Record not found." });
        if (!await permit("update", entity, current)
          || !await permit("update", entity, { ...current, ...data }))
          throw new HTTPException(403, { message: "Update denied." });
        return records.update(entity, current, data);
      }
      if (!typeCheck("update", entity))
        throw new HTTPException(403, { message: "Update denied." });
      const row = await records.update(entity, key, data, predicate("update", entity));
      if (!row) throw new HTTPException(403, { message: "Update denied." });
      return row;
    },
    async deleteRecord(entity: Entity, key: Row) {
      const row = rebac ? key : await records.find(entity, key);
      if (!row) throw new HTTPException(400, { message: "Record not found." });
      if (rebac ? !typeCheck("delete", entity) : !await permit("delete", entity, row))
        throw new HTTPException(403, { message: "Delete denied." });
      if (!await records.remove(entity, row, rebac ? predicate("delete", entity) : undefined))
        throw new HTTPException(403, { message: "Delete denied." });
    },
  };
}

export type EntityOperations = ReturnType<typeof entityService>;

export function entitiesService(ctx: EntityOperations, user: Identity, commit: () => void) {
  async function decorate(entity: Entity, row: Row): Promise<Record<string, unknown>> {
    return {
      ...row,
      $permissions: {
        update: await ctx.permit("update", entity, row, "ui-permission"),
        delete: await ctx.permit("delete", entity, row, "ui-permission"),
      },
    };
  }

  async function save(name: string, data: Record<string, unknown>, key?: Row) {
    const entity = ctx.entityFor(name);
    const fields = Object.keys(data);
    if (fields.some(field => !entity.columns.some(column => column.name === field)
      || Array.isArray(data[field])))
      throw new HTTPException(400, { message: "Unknown or protected column." });
    const values = Object.fromEntries(fields.map(field => [field, data[field]])) as Row;
    if (key && entity.key.length === 1 && entity.key[0] === "id"
      && "id" in data && data.id !== key.id)
      throw new HTTPException(400, { message: "An existing id cannot be changed." });
    if (!key && !await ctx.permit("create", entity, values))
      throw new HTTPException(403, { message: "Create denied." });
    const row = await databaseMutation(() => key
      ? ctx.updateRecord(entity, key, values)
      : ctx.transaction(() => ctx.insert(entity, values)));
    commit();
    return decorate(entity, row);
  }

  return {
    async saveEmbedded(name: string, draft: RecordDraft) {
      const row = await saveEmbedded(ctx, name, draft, user.id);
      commit();
      return decorate(ctx.entityFor(name), row);
    },

    async list(name: string) {
      const entity = ctx.entityFor(name);
      const rows = await ctx.list(entity);
      return Promise.all(rows.map(row => decorate(entity, row)));
    },

    async get(name: string, key: Row) {
      const entity = ctx.entityFor(name);
      const row = await ctx.find(entity, key, "read");
      if (!row)
        throw new HTTPException(403, { message: "Read denied." });
      return decorate(entity, row);
    },

    create: (name: string, data: Record<string, unknown>) => save(name, data),

    update: (name: string, key: Row, data: Record<string, unknown>) => save(name, data, key),

    async delete(name: string, key: Row) {
      const entity = ctx.entityFor(name);
      if (entity.table === "users" && key.id === user.id)
        throw new HTTPException(400, { message: "Cannot delete the acting User." });
      await databaseMutation(() => ctx.deleteRecord(entity, key));
      commit();
      return null;
    },

  };
}
