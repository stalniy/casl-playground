import type { AnyAbility } from "@casl/ability";
import { HTTPException } from "hono/http-exception";
import type { Action } from "../../app/domain";
import type { AbilityCheck } from "../trace";
import type { DbAdapter } from "../db/createDbAdapter";
import { quote, type DataModel, type Entity, type Row } from "../db/model";
import type { traceAuthorization } from "./authorization";

export function entityContext(
  adapter: DbAdapter,
  model: DataModel,
  ability: AnyAbility,
  auth: ReturnType<typeof traceAuthorization>,
) {
  const { query } = adapter;
  const entityFor = (name: string) => {
    const entity = model.entities.find(item => item.name === name || item.table === name);
    if (!entity) throw new HTTPException(400, { message: "Unknown entity." });
    return entity;
  };
  const where = (fields: string[], values: unknown[], offset = 0) => ({
    sql: fields.map((field, i) => `${quote(field)} = $${i + offset + 1}`).join(" AND "),
    params: values,
  });
  const keyWhere = (entity: Entity, key: Row, offset = 0) => {
    if (entity.key.some(field => key[field] === undefined || key[field] === null))
      throw new HTTPException(400, { message: "Missing record key." });
    return where(entity.key, entity.key.map(field => key[field]), offset);
  };
  const matching = async (entity: Entity, fields: string[], values: unknown[]) => {
    const predicate = where(fields, values);
    return (await query<Row>(
      `SELECT * FROM ${quote(entity.table)} WHERE ${predicate.sql}`,
      predicate.params,
    )).rows;
  };
  const find = async (entity: Entity, key: Row) => {
    const predicate = keyWhere(entity, key);
    return (await query<Row>(
      `SELECT * FROM ${quote(entity.table)} WHERE ${predicate.sql}`,
      predicate.params,
    )).rows[0];
  };
  const permit = async (action: Action, entity: Entity, row: Row, purpose?: AbilityCheck["purpose"]) => {
    const hydrated: Record<string, unknown> = { ...row };
    const conditions = JSON.stringify(
      ability.rulesFor(action, entity.name).map(rule => rule.conditions),
    );
    for (const child of model.entities) for (const fk of child.foreignKeys) {
      if (fk.target !== entity.table || fk.targetColumns.some(field => row[field] == null))
        continue;
      const prefix = `${entity.table.replace(/s$/, "")}_`;
      const short = child.table.startsWith(prefix) ? child.table.slice(prefix.length) : "";
      if (!conditions.includes(`"${child.table}"`) && (!short || !conditions.includes(`"${short}"`)))
        continue;
      const rows = await matching(child, fk.columns, fk.targetColumns.map(field => row[field]));
      hydrated[child.table] = rows;
      if (short) hydrated[short] = rows;
    }
    return auth.check(ability, action, entity.name, hydrated, undefined, row, purpose);
  };
  const permitUpdate = async (entity: Entity, current: Row, proposed: Row, message: string) => {
    if (!await permit("update", entity, current) || !await permit("update", entity, proposed))
      throw new HTTPException(403, { message });
  };
  const insert = async (entity: Entity, data: Row) => {
    const fields = Object.keys(data);
    return (await query<Row>(
      `INSERT INTO ${quote(entity.table)} ${fields.length ? `(${fields.map(quote).join(", ")}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(", ")})` : "DEFAULT VALUES"} RETURNING *`,
      Object.values(data),
    )).rows[0];
  };
  const update = async (entity: Entity, current: Row, data: Row) => {
    const fields = Object.keys(data);
    if (!fields.length) return current;
    const predicate = keyWhere(entity, current, fields.length);
    return (await query<Row>(
      `UPDATE ${quote(entity.table)} SET ${fields.map((field, i) => `${quote(field)} = $${i + 1}`).join(", ")} WHERE ${predicate.sql} RETURNING *`,
      [...Object.values(data), ...predicate.params],
    )).rows[0];
  };
  const remove = async (entity: Entity, row: Row) => {
    const predicate = keyWhere(entity, row);
    await query(`DELETE FROM ${quote(entity.table)} WHERE ${predicate.sql}`, predicate.params);
  };
  return {
    ...adapter,
    model,
    ability,
    auth,
    entityFor,
    matching,
    find,
    permit,
    permitUpdate,
    insert,
    update,
    remove,
  };
}

export type EntityContext = ReturnType<typeof entityContext>;
