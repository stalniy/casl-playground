import { HTTPException } from "hono/http-exception";
import { databaseMutation } from "../db/createDbAdapter";
import { keyId, type Entity, type Row } from "../db/model";
import type { EntityContext } from "./entity-context";

export interface RecordDraft {
  action: "create" | "update" | "delete";
  key?: Row;
  data?: Row;
  children?: { field: string; foreignKey: number; operations: RecordDraft[] }[];
}

export async function saveEmbedded(
  ctx: EntityContext,
  name: string,
  draft: RecordDraft,
  actor: string,
) {
  return databaseMutation(() => ctx.transaction(async () => {
    const seen = new Set<string>();
    const writes: (() => Promise<unknown>)[] = [];
    let result: Row | undefined;
    const unavailable = () => new HTTPException(400, { message: "Record unavailable." });
    const enqueue = (entity: Entity, work: () => Promise<unknown>) => writes.push(async () => {
      try {
        return await work();
      }
      catch (error) {
        throw new HTTPException(400, {
          message: `${entity.name}: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    });
    async function prepare(
      entity: Entity,
      op: RecordDraft,
      path: string[],
      bound: Row = {},
      root = false,
    ) {
      try {
        if (root && op.action === "delete") throw new HTTPException(400, { message: "Invalid root operation." });
        if (op.action !== "create" && !op.key) throw unavailable();
        const current = op.action === "create" ? undefined : await ctx.find(entity, op.key!);
        if (op.action !== "create") {
          if (!current || Object.entries(bound).some(([field, value]) => current[field] !== value)
            || !await ctx.permit("read", entity, current)) throw unavailable();
          const id = `${entity.table}:${keyId(entity, current)}`;
          if (seen.has(id)) throw new HTTPException(400, { message: "Duplicate record operation." });
          seen.add(id);
        }
        const data = op.data ?? {};
        if (Object.keys(data).some(field => !entity.columns.some(column => column.name === field)))
          throw new HTTPException(400, { message: "Unknown or protected column." });
        if (Object.entries(bound).some(([field, value]) => field in data && data[field] !== value))
          throw new HTTPException(400, { message: "The enclosing parent reference is fixed." });
        if (current && entity.key.some(field => field in data && data[field] !== current[field]))
          throw new HTTPException(400, { message: "Embedded primary keys cannot be changed." });
        const values: Row = { ...data, ...bound };
        if (!current) {
          for (const column of entity.columns) {
            if (column.name in values) continue;
            values[column.name] = column.defaultValue === null
              ? null
              : (await ctx.query<Row>(
                  `SELECT ${column.defaultValue} AS value`,
                )).rows[0].value;
          }
        }
        const proposed = { ...current, ...values };
        if (op.action === "delete") {
          if (op.children?.length || Object.keys(data).length)
            throw new HTTPException(400, { message: "Delete operations cannot contain changes." });
          if (entity.table === "users" && current!.id === actor)
            throw new HTTPException(400, { message: "Cannot delete the acting User." });
          if (!await ctx.permit("delete", entity, current!))
            throw new HTTPException(403, { message: "Delete denied." });
          enqueue(entity, () => ctx.remove(entity, current!));
          return;
        }
        const changes = Object.fromEntries(Object.entries(values)
          .filter(([field, value]) => !current || current[field] !== value));
        if (!current) {
          if (!await ctx.permit("create", entity, proposed))
            throw new HTTPException(403, { message: "Create denied." });
        }
        else if (Object.keys(changes).length) {
          await ctx.permitUpdate(entity, current, proposed, "Update denied.");
        }
        enqueue(entity, async () => {
          const row = current
            ? await ctx.update(entity, current, changes)
            : await ctx.insert(entity, proposed);
          if (root) result = row;
        });
        for (const section of op.children ?? []) {
          const embedding = entity.embeddings?.find(item => item.field === section.field);
          const child = embedding && ctx.entityFor(embedding.table);
          const fk = child?.foreignKeys.find(item => item.id === section.foreignKey
            && embedding!.foreignKeys.includes(item.id));
          if (!child || !fk || path.includes(child.table))
            throw new HTTPException(400, { message: `Invalid embedded section ${section.field}.` });
          const reference = Object.fromEntries(fk.columns
            .map((field, i) => [field, proposed[fk.targetColumns[i]]]));
          for (const operation of section.operations)
            await prepare(child, operation, [...path, child.table], reference);
        }
      }
      catch (error) {
        if (error instanceof HTTPException) throw new HTTPException(error.status, {
          message: `${entity.name}: ${error.message}`,
        });
        throw error;
      }
    }
    const entity = ctx.entityFor(name);
    await prepare(entity, draft, [entity.table], {}, true);
    for (const write of writes) await write();
    return result!;
  }));
}
