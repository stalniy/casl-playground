import { HTTPException } from "hono/http-exception";
import { keyId, recordKey, type ArrayRelation, type Entity, type Row } from "../db/model";
import type { EntityContext } from "./entity-context";
import { relationKeys } from "./relation-keys";
import { updateRelated } from "./relation-assignment";

export function relationsService(ctx: EntityContext) {
  function resolve(relation: ArrayRelation) {
    const target = ctx.entityFor(relation.target);
    const storage = ctx.entityFor(relation.storage);
    const ownerFk = storage.foreignKeys.find(fk => fk.id === relation.ownerForeignKey)!;
    const targetFk = storage.foreignKeys.find(fk => fk.id === relation.targetForeignKey);
    const matches = (owner: Row) => ctx.matching(
      storage,
      ownerFk.columns,
      ownerFk.targetColumns.map(field => owner[field]),
    );
    const related = (row: Row) => targetFk
      ? ctx.find(target, Object.fromEntries(targetFk.targetColumns.map((field, i) =>
          [field, row[targetFk.columns[i]]])))
      : Promise.resolve(row);
    return { target, storage, ownerFk, targetFk, matches, related };
  }

  async function decorate(entity: Entity, row: Row) {
    const result: Record<string, unknown> = {
      ...row,
      $permissions: {
        update: await ctx.permit("update", entity, row),
        delete: await ctx.permit("delete", entity, row),
      },
    };
    const restricted: string[] = [];
    for (const relation of entity.arrayRelations ?? []) {
      const { target, storage, targetFk, matches, related } = resolve(relation);
      const keys: Record<string, unknown>[] = [];
      for (const match of await matches(row)) {
        const targetRow = await related(match);
        if (!targetRow || (targetFk && !await ctx.permit("read", storage, match))
          || !await ctx.permit("read", target, targetRow)) {
          restricted.push(relation.field);
          continue;
        }
        keys.push(recordKey(target, targetRow));
      }
      result[relation.field] = keys;
    }
    if (restricted.length) result.$restrictedRelations = restricted;
    return result;
  }

  async function change(entity: Entity, owner: Row, data: Record<string, unknown>) {
    for (const relation of entity.arrayRelations ?? []) {
      if (!(relation.field in data)) continue;
      const value = data[relation.field];
      if (!Array.isArray(value))
        throw new HTTPException(400, { message: `${relation.field} must be an array.` });
      const { target, storage, ownerFk, targetFk, matches, related } = resolve(relation);
      const keys = relationKeys(target, value, relation.field);
      const requested: Row[] = [];
      for (const key of keys) {
        const row = await ctx.find(target, key);
        if (!row) throw new HTTPException(400, { message: "Related record not found." });
        if (!await ctx.permit("read", target, row))
          throw new HTTPException(403, { message: "Related record unavailable." });
        requested.push(row);
      }
      const ids = requested.map(row => keyId(target, row));
      if (new Set(ids).size !== ids.length)
        throw new HTTPException(400, { message: `Duplicate key in ${relation.field}.` });
      const current = await matches(owner);
      for (const item of current) {
        if (targetFk && !await ctx.permit("read", storage, item))
          throw new HTTPException(403, { message: "Related record unavailable." });
        const targetRow = await related(item);
        if (!targetRow || !await ctx.permit("read", target, targetRow))
          throw new HTTPException(403, { message: "Related record unavailable." });
        if (ids.includes(keyId(target, targetRow))) continue;
        if (targetFk) {
          if (!await ctx.permit("delete", storage, item))
            throw new HTTPException(403, { message: "Relation delete denied." });
          await ctx.remove(storage, item);
        }
        else {
          await updateRelated(ctx, storage, item, ownerFk.columns, ownerFk.columns.map(() => null));
        }
      }
      for (const item of requested) {
        if (current.some(row => targetFk
          ? targetFk.columns.every((field, i) => row[field] === item[targetFk.targetColumns[i]])
          : keyId(target, row) === keyId(target, item))) continue;
        if (targetFk) {
          const row = {
            ...Object.fromEntries(ownerFk.columns.map((field, i) =>
              [field, owner[ownerFk.targetColumns[i]]])),
            ...Object.fromEntries(targetFk.columns.map((field, i) =>
              [field, item[targetFk.targetColumns[i]]])),
          };
          if (!await ctx.permit("create", storage, row))
            throw new HTTPException(403, { message: "Relation create denied." });
          await ctx.insert(storage, row);
        }
        else {
          if (ownerFk.columns.every(field => item[field] !== null)) {
            const previousKey = Object.fromEntries(ownerFk.targetColumns.map((field, i) =>
              [field, item[ownerFk.columns[i]]]));
            const previousOwner = await ctx.find(entity, previousKey);
            if (previousOwner && !await ctx.permit("update", entity, previousOwner))
              throw new HTTPException(403, { message: "Previous owner update denied." });
          }
          await updateRelated(
            ctx,
            storage,
            item,
            ownerFk.columns,
            ownerFk.targetColumns.map(field => owner[field]),
          );
        }
      }
    }
  }
  return { decorate, change };
}
