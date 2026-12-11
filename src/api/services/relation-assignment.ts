import { HTTPException } from "hono/http-exception";
import { keyId, quote, type Entity, type Row } from "../db/model";
import type { EntityContext } from "./entity-context";

export async function updateRelated(
  ctx: EntityContext,
  entity: Entity,
  row: Row,
  fields: string[],
  values: Row[string][],
  message = "Related update denied.",
) {
  const data = Object.fromEntries(fields.map((field, i) => [field, values[i]]));
  await ctx.permitUpdate(entity, row, { ...row, ...data }, message);
  return ctx.update(entity, row, data);
}

export async function assignChildren(
  ctx: EntityContext,
  parent: Entity,
  key: Row,
  child: Entity,
  foreignKey: number,
  selected: Row[],
) {
  const relation = child.foreignKeys.find(fk => fk.id === foreignKey && fk.target === parent.table);
  if (!relation) throw new HTTPException(400, { message: "Unknown relationship." });
  const parentRow = await ctx.find(parent, key);
  if (!parentRow || !await ctx.permit("read", parent, parentRow))
    throw new HTTPException(403, { message: "Parent record unavailable." });
  const ids = selected.map(key => keyId(child, key));
  if (new Set(ids).size !== ids.length)
    throw new HTTPException(400, { message: "Duplicate child record." });
  const rows = (await ctx.query<Row>(`SELECT * FROM ${quote(child.table)}`)).rows;
  const current: Row[] = [];
  for (const row of rows)
    if (relation.columns.every((column, i) => row[column] === parentRow[relation.targetColumns[i]])
      && await ctx.permit("read", child, row)) current.push(row);
  const requested: Row[] = [];
  for (const key of selected) {
    const row = await ctx.find(child, key);
    if (!row) throw new HTTPException(400, { message: "Child record not found." });
    if (!await ctx.permit("read", child, row))
      throw new HTTPException(403, { message: "Child record unavailable." });
    requested.push(row);
  }
  const changes: { row: Row; values: Row[string][] }[] = [];
  for (const row of current)
    if (!ids.includes(keyId(child, row)))
      changes.push({ row, values: relation.columns.map(() => null) });
  for (const row of requested)
    if (!current.some(item => keyId(child, item) === keyId(child, row)))
      changes.push({ row, values: relation.targetColumns.map(field => parentRow[field]) });
  const updates = changes.map(({ row, values }) => ({
    row,
    data: Object.fromEntries(relation.columns.map((field, i) => [field, values[i]])),
  }));
  for (const { row, data } of updates)
    await ctx.permitUpdate(child, row, { ...row, ...data }, "Child update denied.");
  await ctx.transaction(async () => {
    for (const { row, data } of updates) await ctx.update(child, row, data);
  });
}
