import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { PGlite } from "@electric-sql/pglite";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import type { Environment, ApiContext } from "./context";
import type { PostgresSessions } from "./db/postgres-sessions";
import { introspectPostgres } from "./db/postgres-model";
import { quote, type Entity } from "./db/model";
import { identifier, validate, body } from "./validation";
import { findScenario } from "../scenarios";
import type { Action, Identity } from "../app/domain";
import {
  compileEditedAbility,
  maxAbilitySourceLength,
} from "../auth/edited-ability";
import { traceAuthorization } from "./services/authorization";
import { validatePostgresPolicy } from "./services/postgres-policy";
import { protocolVersion } from "../runtime/protocol";

type Value = string | number | null;
type Row = Record<string, Value>;
const scalar = z.union([z.string(), z.number(), z.null()]);
const keySchema = z.record(z.string(), scalar);
const entityBody = z.record(
  z.string(),
  z.union([scalar, z.array(z.unknown())]),
);
const parseKey = (raw: string) => {
  try {
    return keySchema.parse(JSON.parse(raw));
  }
  catch {
    throw new HTTPException(400, { message: "Invalid record key." });
  }
};

export function createPostgresApi(base: string, sessions: PostgresSessions) {
  const app = new Hono<Environment>().basePath(base);
  app.onError((error, c) => {
    if (error instanceof HTTPException)
      return c.json({ error: error.message }, error.status);
    console.error("CASL Playground API", error);
    return c.json(
      { error: `Playground database request failed. ${error.message}` },
      500,
    );
  });
  app.notFound(c => c.json({ error: "Unknown playground endpoint." }, 404));
  app.get("/health", c =>
    c.json({ service: "casl-playground", protocol: protocolVersion }));
  app.use("*", async (c, next) => {
    c.set(
      "session",
      validate(identifier, c.req.header("x-playground-session")),
    );
    const scenario = findScenario(c.req.header("x-playground-scenario") ?? "");
    if (!scenario)
      throw new HTTPException(400, { message: "Unknown scenario." });
    c.set("scenario", scenario);
    c.set(
      "identity",
      validate(identifier, c.req.header("x-playground-identity")),
    );
    await next();
  });
  const use = <T>(
    c: ApiContext,
    work: (ctx: Awaited<ReturnType<typeof context>>) => Promise<T>,
  ) =>
    sessions.use(c.get("session"), c.get("scenario"), async (db, commit) =>
      work(await context(c, db, commit)));

  async function context(c: ApiContext, db: PGlite, commit: () => void) {
    const trace = c.env.trace;
    async function query<T extends { [key: string]: unknown }>(
      sql: string,
      params: unknown[] = [],
    ) {
      const entry = { sql, params: params as Value[] };
      trace.sql.push(entry);
      trace.steps.push({ kind: "sql", statement: entry });
      try {
        return await db.query<T>(sql, params);
      }
      catch (error) {
        Object.assign(entry, { error: String(error) });
        throw error;
      }
    }
    const model = await introspectPostgres(db);
    const users = (
      await query<Identity & Record<string, unknown>>(
        `SELECT id, name, role, "tenantId" FROM users ORDER BY id`,
      )
    ).rows;
    const requested = c.get("identity");
    const identity = users.find(user => user.id === requested);
    trace.steps.push({ kind: "identity", requested, user: identity ?? null });
    const control = ["/users", "/model", "/ability"].some(path =>
      c.req.path.endsWith(path));
    const user = identity ?? (control ? users[0] : undefined);
    if (!user)
      throw new HTTPException(400, { message: "Unknown simulated identity." });
    const source
      = (
        await query<{ source: string }>(
          "SELECT source FROM playground_policy WHERE id = 1",
        )
      ).rows[0]?.source ?? null;
    const scenario = c.get("scenario");
    const ability = source
      ? compileEditedAbility(source, scenario.id)(user)
      : scenario.ability(user);
    const auth = traceAuthorization(scenario.id, trace, model, "postgres");
    const entityFor = (name: string) => {
      const entity = model.entities.find(
        item => item.name === name || item.table === name,
      );
      if (!entity) throw new HTTPException(400, { message: "Unknown entity." });
      return entity;
    };
    const where = (entity: Entity, key: Row, offset = 0) => {
      if (
        entity.key.some(
          field => key[field] === undefined || key[field] === null,
        )
      )
        throw new HTTPException(400, { message: "Missing record key." });
      return {
        sql: entity.key
          .map((field, index) => `${quote(field)} = $${index + offset + 1}`)
          .join(" AND "),
        params: entity.key.map(field => key[field]),
      };
    };
    const find = async (entity: Entity, key: Row) => {
      const predicate = where(entity, key);
      return (
        await query<Row>(
          `SELECT * FROM ${quote(entity.table)} WHERE ${predicate.sql}`,
          predicate.params,
        )
      ).rows[0];
    };
    const permit = async (action: Action, entity: Entity, row: Row) => {
      const hydrated: Record<string, unknown> = { ...row };
      const conditions = JSON.stringify(
        ability.rulesFor(action, entity.name).map(rule => rule.conditions),
      );
      for (const child of model.entities) for (const fk of child.foreignKeys) {
        if (fk.target !== entity.table || fk.targetColumns.some(field => row[field] == null))
          continue;
        const prefix = `${entity.table.replace(/s$/, "")}_`;
        const short = child.table.startsWith(prefix) ? child.table.slice(prefix.length) : "";
        if (!conditions.includes(`"${child.table}"`) && (!short || !conditions.includes(`"${short}"`))) continue;
        const sql = fk.columns.map((field, i) => `${quote(field)} = $${i + 1}`).join(" AND ");
        const rows = (await query<Row>(`SELECT * FROM ${quote(child.table)} WHERE ${sql}`, fk.targetColumns.map(field => row[field]))).rows;
        hydrated[child.table] = rows;
        if (short) hydrated[short] = rows;
      }
      return auth.check(ability, action, entity.name, hydrated, undefined, row);
    };
    return {
      db,
      commit,
      query,
      model,
      users,
      user,
      ability,
      auth,
      entityFor,
      where,
      find,
      permit,
      source,
    };
  }
  app.get("/users", async c =>
    c.json(
      await use(c, async ({ users }) => ({
        users,
        tenants: [...new Set(users.map(user => user.tenantId))],
      })),
    ));
  app.get("/ability", async c =>
    c.json(await use(c, async ({ source }) => ({ source }))));
  app.put("/ability", async (c) => {
    const { source } = await body(
      c,
      z.strictObject({ source: z.string().max(maxAbilitySourceLength) }),
    );
    return c.json(
      await use(c, async (ctx) => {
        try {
          await validatePostgresPolicy(
            source,
            c.get("scenario").id,
            ctx.users,
            ctx.model,
            ctx.db,
          );
        }
        catch (error) {
          throw new HTTPException(400, {
            message: error instanceof Error ? error.message : String(error),
          });
        }
        await ctx.query(
          "INSERT INTO playground_policy VALUES (1, $1) ON CONFLICT(id) DO UPDATE SET source = excluded.source",
          [source],
        );
        ctx.commit();
        return { source };
      }),
    );
  });
  app.delete("/ability", async (c) => {
    await use(c, async (ctx) => {
      await ctx.query("DELETE FROM playground_policy WHERE id = 1");
      ctx.commit();
    });
    return c.body(null, 204);
  });
  app.get("/model", async c =>
    c.json(
      await use(c, async (ctx) => {
        const saved = (
          await ctx.query<{ sql: string; seeds: string }>(
            "SELECT sql, seeds FROM playground_model WHERE id = 1",
          )
        ).rows[0];
        return { ...ctx.model, ...saved };
      }),
    ));
  const modelInput = z.strictObject({
    sql: z.string().min(1).max(100_000),
    seeds: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  });
  for (const [path, method, save] of [
    ["/model/validate", "post", false],
    ["/model", "put", true],
  ] as const)
    app[method](path, async (c) => {
      const { sql, seeds } = await body(c, modelInput);
      try {
        return c.json(
          await sessions.apply(
            c.get("session"),
            c.get("scenario"),
            sql,
            seeds,
            save,
          ),
        );
      }
      catch (error) {
        return c.json(
          { error: error instanceof Error ? error.message : String(error) },
          400,
        );
      }
    });
  app.post("/model/generate-seeds", async (c) => {
    const { sql } = await body(
      c,
      z.strictObject({ sql: z.string().min(1).max(100_000) }),
    );
    try {
      return c.json(await sessions.generate(sql));
    }
    catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      );
    }
  });
  app.post("/reset", async (c) => {
    await sessions.reset(c.get("session"), c.get("scenario"));
    return c.body(null, 204);
  });
  app.post("/reset-all", async (c) => {
    await sessions.resetAll(c.get("session"));
    return c.body(null, 204);
  });
  async function decorate(
    ctx: Awaited<ReturnType<typeof context>>,
    entity: Entity,
    row: Row,
  ) {
    const result: Record<string, unknown> = { ...row };
    result.$permissions = { update: await ctx.permit("update", entity, row), delete: await ctx.permit("delete", entity, row) };
    const restricted: string[] = [];
    for (const relation of entity.arrayRelations ?? []) {
      const target = ctx.entityFor(relation.target),
        storage = ctx.entityFor(relation.storage);
      const ownerFk = storage.foreignKeys.find(
        fk => fk.id === relation.ownerForeignKey,
      )!;
      const targetFk = storage.foreignKeys.find(
        fk => fk.id === relation.targetForeignKey,
      );
      const ownerWhere = ownerFk.columns
        .map((column, i) => `${quote(column)} = $${i + 1}`)
        .join(" AND ");
      const matches = (
        await ctx.query<Row>(
          `SELECT * FROM ${quote(storage.table)} WHERE ${ownerWhere}`,
          ownerFk.targetColumns.map(field => row[field]),
        )
      ).rows;
      const keys: Row[] = [];
      for (const match of matches) {
        const targetRow = targetFk
          ? await ctx.find(
              target,
              Object.fromEntries(
                targetFk.targetColumns.map((field, i) => [
                  field,
                  match[targetFk.columns[i]],
                ]),
              ),
            )
          : match;
        if (
          !targetRow
          || (targetFk && !await ctx.permit("read", storage, match))
          || !await ctx.permit("read", target, targetRow)
        ) {
          restricted.push(relation.field);
          continue;
        }
        keys.push(
          Object.fromEntries(
            target.key.map(field => [field, targetRow[field]]),
          ),
        );
      }
      result[relation.field] = keys;
    }
    if (restricted.length) result.$restrictedRelations = restricted;
    return result;
  }
  async function changeRelations(
    ctx: Awaited<ReturnType<typeof context>>,
    entity: Entity,
    owner: Row,
    data: Record<string, unknown>,
  ) {
    for (const relation of entity.arrayRelations ?? []) {
      if (!(relation.field in data)) continue;
      const value = data[relation.field];
      if (!Array.isArray(value))
        throw new HTTPException(400, {
          message: `${relation.field} must be an array.`,
        });
      const target = ctx.entityFor(relation.target),
        storage = ctx.entityFor(relation.storage);
      const ownerFk = storage.foreignKeys.find(
        fk => fk.id === relation.ownerForeignKey,
      )!;
      const targetFk = storage.foreignKeys.find(
        fk => fk.id === relation.targetForeignKey,
      );
      const keys: Row[] = value.map((item) => {
        const key
          = (typeof item === "string" || typeof item === "number")
            && target.key.length === 1
            ? { [target.key[0]]: item }
            : item;
        const parsed = keySchema.safeParse(key);
        if (
          !parsed.success
          || Object.keys(parsed.data).length !== target.key.length
          || target.key.some(
            field =>
              parsed.data[field] === null
              || parsed.data[field] === undefined
              || parsed.data[field] === "",
          )
        )
          throw new HTTPException(400, {
            message: `Malformed key in ${relation.field}.`,
          });
        return parsed.data;
      });
      const inputIds = keys.map(key =>
        JSON.stringify(target.key.map(field => key[field])));
      if (new Set(inputIds).size !== inputIds.length)
        throw new HTTPException(400, {
          message: `Duplicate key in ${relation.field}.`,
        });
      const requested: Row[] = [];
      for (const key of keys) {
        const row = await ctx.find(target, key);
        if (!row)
          throw new HTTPException(400, {
            message: "Related record not found.",
          });
        if (!await ctx.permit("read", target, row))
          throw new HTTPException(403, {
            message: "Related record unavailable.",
          });
        requested.push(row);
      }
      const ids = requested.map(row => JSON.stringify(target.key.map(field => row[field])));
      if (new Set(ids).size !== ids.length)
        throw new HTTPException(400, { message: `Duplicate key in ${relation.field}.` });
      const ownerWhere = ownerFk.columns
        .map((column, i) => `${quote(column)} = $${i + 1}`)
        .join(" AND ");
      const current = (
        await ctx.query<Row>(
          `SELECT * FROM ${quote(storage.table)} WHERE ${ownerWhere}`,
          ownerFk.targetColumns.map(field => owner[field]),
        )
      ).rows;
      for (const item of current) {
        if (targetFk && !await ctx.permit("read", storage, item))
          throw new HTTPException(403, { message: "Related record unavailable." });
        const related = targetFk
          ? await ctx.find(
              target,
              Object.fromEntries(
                targetFk.targetColumns.map((field, i) => [
                  field,
                  item[targetFk.columns[i]],
                ]),
              ),
            )
          : item;
        if (
          !related
          || !await ctx.permit("read", target, related)
        )
          throw new HTTPException(403, {
            message: "Related record unavailable.",
          });
        if (
          ids.includes(
            JSON.stringify(target.key.map(field => related[field])),
          )
        )
          continue;
        if (targetFk) {
          if (!await ctx.permit("delete", storage, item))
            throw new HTTPException(403, {
              message: "Relation delete denied.",
            });
          const where = ctx.where(storage, item);
          await ctx.query(
            `DELETE FROM ${quote(storage.table)} WHERE ${where.sql}`,
            where.params,
          );
        }
        else {
          const proposed = {
            ...item,
            ...Object.fromEntries(
              ownerFk.columns.map(field => [field, null]),
            ),
          };
          if (
            !await ctx.permit("update", storage, item)
            || !await ctx.permit("update", storage, proposed)
          )
            throw new HTTPException(403, { message: "Related update denied." });
          const where = ctx.where(storage, item, ownerFk.columns.length);
          await ctx.query(
            `UPDATE ${quote(storage.table)} SET ${ownerFk.columns.map((field, i) => `${quote(field)} = $${i + 1}`).join(", ")} WHERE ${where.sql}`,
            [...ownerFk.columns.map(() => null), ...where.params],
          );
        }
      }
      for (const item of requested) {
        if (
          current.some(row =>
            targetFk
              ? targetFk.columns.every(
                  (field, i) => row[field] === item[targetFk.targetColumns[i]],
                )
              : target.key.every(field => row[field] === item[field]))
        )
          continue;
        if (targetFk) {
          const row = {
            ...Object.fromEntries(
              ownerFk.columns.map((field, i) => [
                field,
                owner[ownerFk.targetColumns[i]],
              ]),
            ),
            ...Object.fromEntries(
              targetFk.columns.map((field, i) => [
                field,
                item[targetFk.targetColumns[i]],
              ]),
            ),
          };
          if (!await ctx.permit("create", storage, row))
            throw new HTTPException(403, {
              message: "Relation create denied.",
            });
          await ctx.query(
            `INSERT INTO ${quote(storage.table)} (${Object.keys(row).map(quote).join(", ")}) VALUES (${Object.keys(
              row,
            )
              .map((_, i) => `$${i + 1}`)
              .join(", ")})`,
            Object.values(row),
          );
        }
        else {
          if (ownerFk.columns.every(field => item[field] !== null)) {
            const previousKey = Object.fromEntries(ownerFk.targetColumns.map((field, i) =>
              [field, item[ownerFk.columns[i]]]));
            const previousOwner = await ctx.find(entity, previousKey);
            if (previousOwner && !await ctx.permit("update", entity, previousOwner))
              throw new HTTPException(403, { message: "Previous owner update denied." });
          }
          const values = ownerFk.targetColumns.map(field => owner[field]);
          const proposed = {
            ...item,
            ...Object.fromEntries(
              ownerFk.columns.map((field, i) => [field, values[i]]),
            ),
          };
          if (
            !await ctx.permit("update", storage, item)
            || !await ctx.permit("update", storage, proposed)
          )
            throw new HTTPException(403, { message: "Related update denied." });
          const where = ctx.where(storage, item, values.length);
          await ctx.query(
            `UPDATE ${quote(storage.table)} SET ${ownerFk.columns.map((field, i) => `${quote(field)} = $${i + 1}`).join(", ")} WHERE ${where.sql}`,
            [...values, ...where.params],
          );
        }
      }
    }
  }
  app.get("/entities/:entity", async c =>
    c.json(
      await use(c, async (ctx) => {
        const entity = ctx.entityFor(c.req.param("entity"));
        const filter = ctx.auth.predicate(ctx.ability, "read", entity.name);
        const rows = (
          await ctx.query<Row>(
            `SELECT * FROM ${quote(entity.table)} WHERE ${filter.sql} ORDER BY ${entity.key.map(quote).join(", ")}`,
            filter.params,
          )
        ).rows;
        return Promise.all(rows.map(row => decorate(ctx, entity, row)));
      }),
    ));
  app.get("/entities/:entity/:key", async c =>
    c.json(
      await use(c, async (ctx) => {
        const entity = ctx.entityFor(c.req.param("entity"));
        const row = await ctx.find(entity, parseKey(c.req.param("key")));
        if (!row)
          throw new HTTPException(400, { message: "Record not found." });
        if (!await ctx.permit("read", entity, row))
          throw new HTTPException(403, { message: "Read denied." });
        return decorate(ctx, entity, row);
      }),
    ));
  for (const method of ["post", "patch"] as const)
    app[method](
      method === "post" ? "/entities/:entity" : "/entities/:entity/:key",
      async (c) => {
        const data = await body(c, entityBody);
        return c.json(
          await use(c, async (ctx) => {
            const entity = ctx.entityFor(c.req.param("entity"));
            const relationFields = new Set(
              (entity.arrayRelations ?? []).map(item => item.field),
            );
            const fields = Object.keys(data).filter(
              field => !relationFields.has(field),
            );
            if (
              fields.some(
                field =>
                  !entity.columns.some(column => column.name === field)
                  || Array.isArray(data[field]),
              )
            )
              throw new HTTPException(400, {
                message: "Unknown or protected column.",
              });
            const values = fields.map(field => data[field]);
            let current: Row | undefined;
            if (method === "patch") {
              current = await ctx.find(entity, parseKey(c.req.param("key")));
              if (!current)
                throw new HTTPException(400, { message: "Record not found." });
              if (
                entity.key.length === 1
                && entity.key[0] === "id"
                && "id" in data
                && data.id !== current.id
              )
                throw new HTTPException(400, {
                  message: "An existing id cannot be changed.",
                });
              if (
                !await ctx.permit("update", entity, current)
                || !await ctx.permit("update", entity, {
                  ...current,
                  ...Object.fromEntries(
                    fields.map(field => [field, data[field]]),
                  ),
                } as Row)
              )
                throw new HTTPException(403, { message: "Update denied." });
            }
            else if (
              !await ctx.permit(
                "create",
                entity,
                Object.fromEntries(fields.map(field => [field, data[field]])) as Row,
              )
            )
              throw new HTTPException(403, { message: "Create denied." });
            try {
              await ctx.query("BEGIN");
              let row: Row;
              if (current) {
                const where = ctx.where(
                  entity,
                  parseKey(c.req.param("key")),
                  fields.length,
                );
                row = fields.length
                  ? (
                      await ctx.query<Row>(
                        `UPDATE ${quote(entity.table)} SET ${fields.map((field, index) => `${quote(field)} = $${index + 1}`).join(", ")} WHERE ${where.sql} RETURNING *`,
                        [...values, ...where.params],
                      )
                    ).rows[0]
                  : current;
              }
              else
                row = (
                  await ctx.query<Row>(
                    `INSERT INTO ${quote(entity.table)} ${fields.length ? `(${fields.map(quote).join(", ")}) VALUES (${fields.map((_, index) => `$${index + 1}`).join(", ")})` : "DEFAULT VALUES"} RETURNING *`,
                    values,
                  )
                ).rows[0];
              await changeRelations(ctx, entity, row, data);
              await ctx.query("COMMIT");
              ctx.commit();
              return decorate(ctx, entity, row);
            }
            catch (error) {
              await ctx.query("ROLLBACK");
              if (error instanceof HTTPException) throw error;
              throw new HTTPException(400, {
                message: error instanceof Error ? error.message : String(error),
              });
            }
          }),
          method === "post" ? 201 : 200,
        );
      },
    );
  app.delete("/entities/:entity/:key", async c =>
    c.json(
      await use(c, async (ctx) => {
        const entity = ctx.entityFor(c.req.param("entity")),
          key = parseKey(c.req.param("key"));
        const row = await ctx.find(entity, key);
        if (!row)
          throw new HTTPException(400, { message: "Record not found." });
        if (entity.table === "users" && row.id === ctx.user.id)
          throw new HTTPException(400, {
            message: "Cannot delete the acting User.",
          });
        if (!await ctx.permit("delete", entity, row))
          throw new HTTPException(403, { message: "Delete denied." });
        try {
          const where = ctx.where(entity, key);
          await ctx.query(
            `DELETE FROM ${quote(entity.table)} WHERE ${where.sql}`,
            where.params,
          );
        }
        catch (error) {
          throw new HTTPException(400, {
            message: error instanceof Error ? error.message : String(error),
          });
        }
        ctx.commit();
        return null;
      }),
    ));
  app.patch("/entities/:entity/:key/relations/:child/:fk", async (c) => {
    const { selected } = await body(
      c,
      z.strictObject({ selected: z.array(keySchema) }),
    );
    return c.json(
      await use(c, async (ctx) => {
        const parent = ctx.entityFor(c.req.param("entity")),
          child = ctx.entityFor(c.req.param("child"));
        const relation = child.foreignKeys.find(
          fk =>
            fk.id === Number(c.req.param("fk")) && fk.target === parent.table,
        );
        if (!relation)
          throw new HTTPException(400, { message: "Unknown relationship." });
        const parentRow = await ctx.find(parent, parseKey(c.req.param("key")));
        if (
          !parentRow
          || !await ctx.permit("read", parent, parentRow)
        )
          throw new HTTPException(403, {
            message: "Parent record unavailable.",
          });
        const ids = selected.map(key =>
          JSON.stringify(child.key.map(field => key[field])));
        if (new Set(ids).size !== ids.length)
          throw new HTTPException(400, { message: "Duplicate child record." });
        const rows = (
          await ctx.query<Row>(`SELECT * FROM ${quote(child.table)}`)
        ).rows;
        const current: Row[] = [];
        for (const row of rows)
          if (relation.columns.every((column, i) =>
            row[column] === parentRow[relation.targetColumns[i]])
          && await ctx.permit("read", child, row)) current.push(row);
        const requested: Row[] = [];
        for (const key of selected) {
          const row = await ctx.find(child, key);
          if (!row)
            throw new HTTPException(400, {
              message: "Child record not found.",
            });
          if (!await ctx.permit("read", child, row))
            throw new HTTPException(403, {
              message: "Child record unavailable.",
            });
          requested.push(row);
        }
        const changes: { row: Row; values: Value[] }[] = [];
        for (const row of current)
          if (
            !ids.includes(JSON.stringify(child.key.map(field => row[field])))
          )
            changes.push({ row, values: relation.columns.map(() => null) });
        for (const row of requested)
          if (
            !current.some(item =>
              child.key.every(field => item[field] === row[field]))
          )
            changes.push({
              row,
              values: relation.targetColumns.map(field => parentRow[field]),
            });
        for (const { row, values } of changes) {
          const proposed = {
            ...row,
            ...Object.fromEntries(
              relation.columns.map((field, i) => [field, values[i]]),
            ),
          };
          if (
            !await ctx.permit("update", child, row)
            || !await ctx.permit("update", child, proposed)
          )
            throw new HTTPException(403, { message: "Child update denied." });
        }
        try {
          await ctx.query("BEGIN");
          for (const { row, values } of changes) {
            const where = ctx.where(child, row, values.length);
            await ctx.query(
              `UPDATE ${quote(child.table)} SET ${relation.columns.map((field, i) => `${quote(field)} = $${i + 1}`).join(", ")} WHERE ${where.sql}`,
              [...values, ...where.params],
            );
          }
          await ctx.query("COMMIT");
          ctx.commit();
          return null;
        }
        catch (error) {
          await ctx.query("ROLLBACK");
          throw new HTTPException(400, {
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );
  });
  app.get("/database", async (c) => {
    const dump = await use(c, async (ctx) => {
      const path = (await ctx.query<{ search_path: string }>("SHOW search_path")).rows[0].search_path;
      const sql = await (await pgDump({ pg: ctx.db })).text();
      return `${sql}\nSELECT pg_catalog.set_config('search_path', '${path.replaceAll("'", "''")}', false);\n`;
    });
    return new Response(dump, {
      headers: {
        "content-type": "application/sql; charset=utf-8",
        "content-disposition": `attachment; filename="casl-${c.get("scenario").id}.sql"`,
      },
    });
  });
  return app;
}
