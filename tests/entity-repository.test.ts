import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { createDbAdapter } from "../src/api/infrastructure/db/createDbAdapter";
import { createPostgresDb, quote } from "../src/api/infrastructure/db/postgres-schema";
import {
  entityRepository,
  type RecordPredicate,
} from "../src/api/infrastructure/repositories/entity-repository";
import { findEntitySchema } from "../src/api/infrastructure/repositories/entity-schema-repository";
import type { ExecutionTrace } from "../src/api/application/trace";

describe(entityRepository.name, () => {
  const tenantIs = (tenant: string): RecordPredicate => (alias, offset) => ({
    sql: `${quote(alias)}.tenant = $${offset + 1}`,
    params: [tenant],
  });

  it("returns the current row for an empty update or one containing no columns", async () => {
    await using fixture = await setup();
    const { entity, repository, trace } = fixture;
    const current = { id: "one", title: "Original" };
    const predicate = vi.fn(() => ({ sql: "false", params: [] }));

    expect(await repository.update(entity, current, {})).toBe(current);
    expect(await repository.update(entity, current, {}, predicate)).toBe(current);
    expect(await repository.update(entity, current, { children: [] }, predicate)).toBe(current);
    expect(predicate).not.toHaveBeenCalled();
    expect(trace.sql).toEqual([]);
  });

  it("evaluates defaults, fills missing nullable columns and preserves supplied values", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;
    const data = { title: "Supplied", tenant: null };

    expect(await repository.defaults(entity, data)).toEqual({
      id: expect.any(String),
      title: "Supplied",
      tenant: null,
      notes: null,
      payload: {},
    });
    expect(data).toEqual({ title: "Supplied", tenant: null });
  });

  it("updates only physical columns and binds their values in order", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;

    expect(await repository.update(entity, { id: "one" }, {
      children: [],
      title: "Changed",
      tenant: "b",
    })).toEqual({ id: "one", title: "Changed", tenant: "b", notes: null, payload: {} });
    expect(await repository.find(entity, { id: "two" })).toMatchObject({ title: "Original", tenant: "b" });
  });

  it("writes authorized proposed values and checks both current and proposed rows", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;
    const predicate = tenantIs("a");
    const current = { id: "one" };

    const updated = await repository.update(entity, current, {
      title: "Changed",
      payload: "{\"updated\":true}",
      children: [],
    }, predicate);
    expect(updated).toEqual({ id: "one", title: "Changed", tenant: "a", notes: null, payload: { updated: true } });
    expect(await repository.update(entity, current, { tenant: "b" }, predicate)).toBeUndefined();
    expect(await repository.update(entity, { id: "two" }, { tenant: "a" }, predicate)).toBeUndefined();
    expect(await repository.find(entity, current)).toEqual(updated);
    expect(await repository.find(entity, { id: "two" })).toMatchObject({ tenant: "b" });
  });

  it("inserts only physical columns and applies an optional predicate", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;

    expect(await repository.create(entity, { title: "New", children: [] }))
      .toEqual({ id: expect.any(String), title: "New", tenant: "a", notes: null, payload: {} });
    expect(await repository.create(entity, {
      id: "allowed",
      tenant: "a",
      payload: "{\"created\":true}",
      children: [],
    }, tenantIs("a"))).toMatchObject({ id: "allowed", tenant: "a", payload: { created: true } });
    expect(await repository.create(entity, { id: "denied", tenant: "b" }, tenantIs("a"))).toBeUndefined();
    expect(await repository.find(entity, { id: "denied" })).toBeUndefined();
  });

  it("finds records with optional filters and selects permission flags with the correct parameters", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;
    const read = () => ({ sql: "true", params: [] });
    const update = tenantIs("a");
    const remove = tenantIs("b");
    const permissions = {
      read: { allowed: read, defaultFieldAllowed: read, fieldGroups: [] },
      update: { allowed: update, defaultFieldAllowed: () => ({ sql: "false", params: [] }), fieldGroups: [{ fields: ["title"], predicate: update }] },
      delete: { allowed: remove },
    };

    expect(await repository.find(entity, { id: "one" })).toMatchObject({ id: "one" });
    expect(await repository.find(entity, { id: "one" }, tenantIs("b"))).toBeUndefined();
    expect(await repository.find(entity, { id: "one" }, tenantIs("a"), permissions))
      .toMatchObject({ id: "one", $permissions: { read: { allowed: true, defaultFieldAllowed: true, fields: {} }, update: { allowed: true, defaultFieldAllowed: false, fields: { title: true } }, delete: false } });
    expect(await repository.list(entity, tenantIs("b"), permissions))
      .toEqual([expect.objectContaining({ id: "two", $permissions: { read: { allowed: true, defaultFieldAllowed: true, fields: {} }, update: { allowed: false, defaultFieldAllowed: false, fields: { title: false } }, delete: true } })]);
  });

  it("binds composite references and prohibits changing any embedded foreign key", async () => {
    const db = resultValue(await createPostgresDb(`
      CREATE TABLE parents (
        tenant text, code text, payload jsonb DEFAULT '"default"'::jsonb,
        PRIMARY KEY (tenant, code)
      );
      CREATE TABLE owners (id text PRIMARY KEY DEFAULT gen_random_uuid()::text);
      CREATE TABLE children (
        id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
        tenant text NOT NULL, parent_code text NOT NULL,
        owner_id text REFERENCES owners(id), title text DEFAULT 'New',
        FOREIGN KEY (tenant, parent_code) REFERENCES parents(tenant, code)
      );
      COMMENT ON TABLE parents IS '@embed(children as children)';
      INSERT INTO parents (tenant, code) VALUES ('b', 'other');
      INSERT INTO owners VALUES ('one'), ('two');
      INSERT INTO children (id, tenant, parent_code, owner_id)
        VALUES ('other', 'b', 'other', 'one');
    `, {}));
    try {
      const schema = resultValue(await findEntitySchema(db));
      const trace: ExecutionTrace = { steps: [], sql: [], authorization: [] };
      const repository = entityRepository(createDbAdapter(db, trace), schema);
      const parent = schema.getEntityTypeOrThrow("parents");
      const child = schema.getEntityTypeOrThrow("children");
      const childData = { id: "created", tenant: "a", parent_code: "new", owner_id: "one", title: "Changed" };
      expect(schema.getUpdateSchema(child, false).parse(childData)).toEqual({
        tenant: "a",
        parent_code: "new",
        owner_id: "one",
        title: "Changed",
      });
      expect(schema.getUpdateSchema(child, true).parse(childData)).toEqual({ title: "Changed" });
      const foreignKey = parent.embeddings![0].foreignKeys[0];
      const key = { tenant: "a", code: "new" };
      const saved = resultValue(await repository.createAggregateRoot(parent, {
        action: "create",
        data: key,
        children: [{ field: "children", foreignKey, operations: [{
          action: "create",
          data: { id: "created", tenant: "b", parent_code: "other", owner_id: "one" },
        }] }],
      }, tenantIs("a")));
      expect(saved.payload).toBe("default");
      expect(await repository.find(child, { id: "created" })).toEqual({
        id: "created",
        tenant: "a",
        parent_code: "new",
        owner_id: "one",
        title: "New",
      });

      await expect(repository.updateAggregateRoot(parent, {
        action: "update",
        key,
        children: [{ field: "children", foreignKey, operations: [
          { action: "update", key: { id: "created" }, data: { title: "Changed" } },
          { action: "update", key: { id: "created" }, data: { owner_id: "two" } },
        ] }],
      }, tenantIs("a"))).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("keys cannot be changed") } });
      expect(await repository.find(child, { id: "created" })).toMatchObject({
        owner_id: "one",
        title: "New",
      });

      await expect(repository.updateAggregateRoot(parent, {
        action: "update",
        key,
        children: [{ field: "children", foreignKey, operations: [
          { action: "delete", key: { id: "other" } },
        ] }],
      }, tenantIs("a"))).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Record unavailable") } });
      expect(await repository.find(child, { id: "other" })).toMatchObject({ tenant: "b" });

      resultValue(await repository.updateAggregateRoot(parent, {
        action: "update",
        key,
        children: [{ field: "children", foreignKey, operations: [
          { action: "delete", key: { id: "created" } },
          { action: "create", data: { id: "created", owner_id: "two" } },
        ] }],
      }, tenantIs("a")));
      expect(await repository.find(child, { id: "created" })).toMatchObject({
        tenant: "a",
        parent_code: "new",
        owner_id: "two",
      });
    }
    finally {
      await db.close();
    }
  });

  it("isolates concurrent aggregate transactions when one save fails", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;
    const [failed, saved] = await Promise.all([
      repository.createAggregateRoot(entity, {
        action: "create",
        data: { id: "duplicate", tenant: "b" },
      }, tenantIs("a")),
      repository.createAggregateRoot(entity, {
        action: "create",
        data: { id: "concurrent", tenant: "a" },
      }, tenantIs("a")),
    ]);
    expect(failed).toMatchObject({
      ok: false,
      error: { kind: "denied", message: "Document: Record unavailable." },
    });
    expect(saved).toMatchObject({ ok: true, value: { id: "concurrent" } });
    expect(await repository.find(entity, { id: "duplicate" })).toBeUndefined();
    expect(await repository.find(entity, { id: "concurrent" })).toMatchObject({ tenant: "a" });
  });

  async function setup() {
    const db = resultValue(await createPostgresDb(`CREATE TABLE documents (
      id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
      title text DEFAULT 'Untitled', tenant text DEFAULT 'a',
      notes text, payload jsonb DEFAULT '{}'::jsonb
    );`, {
      documents: [
        { id: "one", title: "Original", tenant: "a" },
        { id: "two", title: "Original", tenant: "b" },
      ],
    }));
    try {
      const schema = resultValue(await findEntitySchema(db));
      const trace: ExecutionTrace = { steps: [], sql: [], authorization: [] };
      return {
        entity: schema.getEntityTypeOrThrow("Document"),
        repository: entityRepository(createDbAdapter(db, trace), schema),
        trace,
        async [Symbol.asyncDispose]() { await db.close(); },
      };
    }
    catch (error) {
      await db.close();
      throw error;
    }
  }
});
