import type { AnyAbility } from "@casl/ability";
import type { Database, SqlValue } from "sql.js";
import type { Action, Identity } from "../../app/domain";
import type { createDbAdapter } from "../db/createDbAdapter";
import { keyPredicate, quote, recordKey, type DataModel, type Entity } from "../db/model";
import type { Authorization } from "./authorization";
import { failure, success, type Result } from "./result";

type RecordValue = Record<string, SqlValue>;

export function entitiesService(
  db: Database,
  q: ReturnType<typeof createDbAdapter>,
  model: DataModel,
  authorization: Authorization,
  ability: AnyAbility,
  user: Identity,
  commit: () => void,
) {
  const entityFor = (name: string) =>
    model.entities.find(entity => entity.name === name || entity.table === name);
  const select = (entity: Entity) =>
    `SELECT ${entity.rowid ? "rowid, " : ""}* FROM ${quote(entity.table)}`;
  const find = (entity: Entity, key: RecordValue) => {
    const where = keyPredicate(entity, key);
    return q.findAll<RecordValue>(`${select(entity)} WHERE ${where.sql}`, where.params)[0];
  };
  const permit = (action: Action, entity: Entity, row?: RecordValue) =>
    authorization.check(ability, action, entity.name, row);
  const invalidEntity = () => failure("invalid", "Unknown entity.");
  const validFields = (entity: Entity, data: RecordValue) =>
    Object.keys(data).every(
      field => entity.columns.some(column => column.name === field) && field !== "rowid",
    );
  const mutation = <T>(work: () => T): Result<T> => {
    try {
      const result = work();
      commit();
      return success(result);
    }
    catch (error) {
      return failure("invalid", error instanceof Error ? error.message : String(error));
    }
  };
  return {
    model() {
      return success(model);
    },
    list(name: string): Result<RecordValue[]> {
      const entity = entityFor(name);
      if (!entity) return invalidEntity();
      const filter = authorization.predicate(ability, "read", entity.name);
      const order = entity.rowid ? "rowid" : entity.key.map(quote).join(", ");
      try {
        return success(
          q.findAll<RecordValue>(
            `${select(entity)} WHERE ${filter.sql} ORDER BY ${order}`,
            filter.params,
          ),
        );
      }
      catch (error) {
        if (error instanceof Error && /no such column/.test(error.message)) return success([]);
        throw error;
      }
    },
    get(name: string, key: RecordValue): Result<RecordValue> {
      const entity = entityFor(name);
      if (!entity) return invalidEntity();
      const row = find(entity, key);
      if (!row) return failure("invalid", "Record not found.");
      if (!permit("read", entity, row)) return failure("forbidden", "Read denied.");
      return success(row);
    },
    create(name: string, data: RecordValue): Result<RecordValue> {
      const entity = entityFor(name);
      if (!entity) return invalidEntity();
      if (!validFields(entity, data)) return failure("invalid", "Unknown or protected column.");
      if (!permit("create", entity, data)) return failure("forbidden", "Create denied.");
      return mutation(() => {
        const fields = Object.keys(data);
        const [created] = q.findAll<RecordValue>(
          `INSERT INTO ${quote(entity.table)} ${fields.length ? `(${fields.map(quote).join(", ")}) VALUES (${fields.map(() => "?").join(", ")})` : "DEFAULT VALUES"} RETURNING ${entity.rowid ? "rowid, " : ""}*`,
          Object.values(data),
        );
        return created;
      });
    },
    update(name: string, key: RecordValue, data: RecordValue): Result<RecordValue> {
      const entity = entityFor(name);
      if (!entity) return invalidEntity();
      if (!validFields(entity, data) || !Object.keys(data).length)
        return failure("invalid", "No valid columns to update.");
      const current = find(entity, key);
      if (!current) return failure("invalid", "Record not found.");
      if (entity.key.length === 1 && entity.key[0] === "id" && "id" in data && data.id !== current.id)
        return failure("invalid", "An existing id cannot be changed.");
      if (!permit("update", entity, current) || !permit("update", entity, { ...current, ...data }))
        return failure("forbidden", "Update denied.");
      return mutation(() => {
        const where = keyPredicate(entity, key);
        q.run(
          `UPDATE ${quote(entity.table)} SET ${Object.keys(data)
            .map(field => `${quote(field)} = ?`)
            .join(", ")} WHERE ${where.sql}`,
          [...Object.values(data), ...where.params],
        );
        return find(entity, recordKey(entity, { ...current, ...data })) ?? { ...current, ...data };
      });
    },
    delete(name: string, key: RecordValue): Result<void> {
      const entity = entityFor(name);
      if (!entity) return invalidEntity();
      const current = find(entity, key);
      if (!current) return failure("invalid", "Record not found.");
      if (entity.table === "users" && current.id === user.id)
        return failure("invalid", "Cannot delete the acting User.");
      if (!permit("delete", entity, current)) return failure("forbidden", "Delete denied.");
      return mutation(() => {
        const where = keyPredicate(entity, key);
        q.run(`DELETE FROM ${quote(entity.table)} WHERE ${where.sql}`, where.params);
      });
    },
    assign(
      parentName: string,
      parentKey: RecordValue,
      childName: string,
      fkId: number,
      selected: RecordValue[],
    ): Result<void> {
      const parent = entityFor(parentName),
        child = entityFor(childName);
      if (!parent || !child) return invalidEntity();
      const relation = child.foreignKeys.find(fk => fk.id === fkId && fk.target === parent.table);
      if (!relation) return failure("invalid", "Unknown relationship.");
      const parentRow = find(parent, parentKey);
      if (!parentRow || !permit("read", parent, parentRow))
        return failure("forbidden", "Parent record unavailable.");
      const selectedKeys = selected.map(key => JSON.stringify(key));
      if (selectedKeys.length !== new Set(selectedKeys).size)
        return failure("invalid", "Duplicate child record.");
      const all = q.findAll<RecordValue>(select(child));
      const current = all.filter(
        row =>
          relation.columns.every(
            (column, i) => row[column] === parentRow[relation.targetColumns[i] || parent.key[i]],
          ) && permit("read", child, row),
      );
      const requested = selected.map(key => find(child, key));
      if (requested.some(row => !row)) return failure("invalid", "Child record not found.");
      if (requested.some(row => !permit("read", child, row)))
        return failure("forbidden", "Child record unavailable.");
      const change = new Map<string, { row: RecordValue; values: SqlValue[] }>();
      for (const row of current)
        if (!selectedKeys.includes(JSON.stringify(recordKey(child, row))))
          change.set(JSON.stringify(recordKey(child, row)), {
            row,
            values: relation.columns.map(() => null),
          });
      for (const row of requested as RecordValue[])
        if (
          !current.some(
            item =>
              JSON.stringify(recordKey(child, item)) === JSON.stringify(recordKey(child, row)),
          )
        )
          change.set(JSON.stringify(recordKey(child, row)), {
            row,
            values: relation.columns.map(
              (_, i) => parentRow[relation.targetColumns[i] || parent.key[i]],
            ),
          });
      for (const { row, values } of change.values()) {
        const proposed = {
          ...row,
          ...Object.fromEntries(relation.columns.map((field, i) => [field, values[i]])),
        };
        if (!permit("update", child, row) || !permit("update", child, proposed))
          return failure("forbidden", "Child update denied.");
      }
      try {
        q.run("BEGIN", [], false);
        for (const { row, values } of change.values()) {
          const where = keyPredicate(child, recordKey(child, row));
          q.run(
            `UPDATE ${quote(child.table)} SET ${relation.columns.map(field => `${quote(field)} = ?`).join(", ")} WHERE ${where.sql}`,
            [...values, ...where.params],
          );
        }
        q.run("COMMIT", [], false);
        commit();
        return success(undefined);
      }
      catch (error) {
        q.run("ROLLBACK", [], false);
        return failure("invalid", error instanceof Error ? error.message : String(error));
      }
    },
  };
}
