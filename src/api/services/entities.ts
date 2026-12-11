import { HTTPException } from "hono/http-exception";
import type { Identity } from "../../app/domain";
import { databaseMutation } from "../db/createDbAdapter";
import { quote, type Row } from "../db/model";
import type { EntityContext } from "./entity-context";
import { relationsService } from "./relations";
import { assignChildren } from "./relation-assignment";

export function entitiesService(ctx: EntityContext, user: Identity, commit: () => void) {
  const relations = relationsService(ctx);
  async function getRecord(name: string, key: Row) {
    const entity = ctx.entityFor(name);
    const row = await ctx.find(entity, key);
    if (!row) throw new HTTPException(400, { message: "Record not found." });
    return { entity, row };
  }
  async function save(name: string, data: Record<string, unknown>, key?: Row) {
    const entity = ctx.entityFor(name);
    const relationFields = new Set((entity.arrayRelations ?? []).map(item => item.field));
    const fields = Object.keys(data).filter(field => !relationFields.has(field));
    if (fields.some(field => !entity.columns.some(column => column.name === field)
      || Array.isArray(data[field])))
      throw new HTTPException(400, { message: "Unknown or protected column." });
    const values = Object.fromEntries(fields.map(field => [field, data[field]])) as Row;
    const current = key ? (await getRecord(name, key)).row : undefined;
    if (current) {
      if (entity.key.length === 1 && entity.key[0] === "id"
        && "id" in data && data.id !== current.id)
        throw new HTTPException(400, { message: "An existing id cannot be changed." });
      await ctx.permitUpdate(entity, current, { ...current, ...values }, "Update denied.");
    }
    else if (!await ctx.permit("create", entity, values))
      throw new HTTPException(403, { message: "Create denied." });
    const row = await databaseMutation(() => ctx.transaction(async () => {
      const row = current
        ? await ctx.update(entity, current, values)
        : await ctx.insert(entity, values);
      await relations.change(entity, row, data);
      return row;
    }));
    commit();
    return relations.decorate(entity, row);
  }
  return {
    async list(name: string) {
      const entity = ctx.entityFor(name);
      const filter = ctx.auth.predicate(ctx.ability, "read", entity.name);
      const rows = (await ctx.query<Row>(
        `SELECT * FROM ${quote(entity.table)} WHERE ${filter.sql} ORDER BY ${entity.key.map(quote).join(", ")}`,
        filter.params,
      )).rows;
      return Promise.all(rows.map(row => relations.decorate(entity, row)));
    },
    async get(name: string, key: Row) {
      const { entity, row } = await getRecord(name, key);
      if (!await ctx.permit("read", entity, row))
        throw new HTTPException(403, { message: "Read denied." });
      return relations.decorate(entity, row);
    },
    create: (name: string, data: Record<string, unknown>) => save(name, data),
    update: (name: string, key: Row, data: Record<string, unknown>) => save(name, data, key),
    async delete(name: string, key: Row) {
      const { entity, row } = await getRecord(name, key);
      if (entity.table === "users" && row.id === user.id)
        throw new HTTPException(400, { message: "Cannot delete the acting User." });
      if (!await ctx.permit("delete", entity, row))
        throw new HTTPException(403, { message: "Delete denied." });
      await databaseMutation(() => ctx.remove(entity, row));
      commit();
      return null;
    },
    async assign(name: string, key: Row, child: string, foreignKey: number, selected: Row[]) {
      await databaseMutation(() => assignChildren(
        ctx,
        ctx.entityFor(name),
        key,
        ctx.entityFor(child),
        foreignKey,
        selected,
      ));
      commit();
      return null;
    },
  };
}
