import { resultValue } from "./result-value.ts";
import { createMongoAbility } from "@casl/ability";
import { describe, expect, it, vi } from "vitest";
import { createPostgresDb } from "./postgres-db.ts";
import { quote } from "../src/api/infra/db/quote.ts";
import {
  EntityRepository,
  type EntityPredicate,
} from "../src/api/infra/repositories/EntityRepository.ts";
import { EntitySchemaRepository } from "../src/api/infra/repositories/EntitySchemaRepository.ts";
import type { ExecutionTrace } from "../src/api/app/trace.ts";
import { EntityAuthorizationService } from "../src/api/app/services/EntityAuthorizationService.ts";
import { EntityService } from "../src/api/app/services/EntityService.ts";
import { createEntitySchemaService } from "./entity-schema-service.ts";
import type { SaveEntityInstruction } from "../src/app/domain.ts";
import type { DbAdapter } from "../src/api/infra/db/createDbAdapter.ts";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds.ts";

const tenantIs = (tenant: string): EntityPredicate => (alias, offset) => ({
  sql: `${quote(alias)}.tenant = $${offset + 1}`,
  params: [tenant],
});

describe(EntityRepository.name, () => {
  it("wraps the current row for an empty update or one containing no columns", async () => {
    await using fixture = await setup();
    const { entity, repository, trace } = fixture;
    const current = { id: "one", title: "Original" };
    const predicate = vi.fn(() => ({ sql: "false", params: [] }));

    const updated = await repository.update(entity, current, {});
    expect(updated?.type).toBe(entity);
    expect(updated?.props).toBe(current);
    expect((await repository.update(entity, current, {}, predicate))?.props).toBe(current);
    const unchanged = await repository.update(entity, current, { children: [] }, predicate);
    expect(unchanged?.props).toBe(current);
    expect(predicate).not.toHaveBeenCalled();
    expect(trace.sql).toEqual([]);
  });

  it("updates only physical columns and binds their values in order", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;

    const updated = await repository.update(entity, { id: "one" }, {
      children: [],
      title: "Changed",
      tenant: "b",
    });
    expect(updated?.type).toBe(entity);
    expect(updated?.props).toEqual({ id: "one", title: "Changed", tenant: "b", notes: null, payload: {} });
    expect((await repository.find(entity, { id: "two" }))?.props).toMatchObject({ title: "Original", tenant: "b" });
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
    expect(updated?.type).toBe(entity);
    expect(updated?.props).toEqual({ id: "one", title: "Changed", tenant: "a", notes: null, payload: { updated: true } });
    expect(await repository.update(entity, current, { tenant: "b" }, predicate)).toBeUndefined();
    expect(await repository.update(entity, { id: "two" }, { tenant: "a" }, predicate)).toBeUndefined();
    expect(await repository.find(entity, current)).toEqual(updated);
    expect((await repository.find(entity, { id: "two" }))?.props).toMatchObject({ tenant: "b" });
  });

  it("inserts only physical columns and applies an optional predicate", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;

    const created = await repository.create(entity, { title: "New", children: [] });
    expect(created?.type).toBe(entity);
    expect(created?.props)
      .toEqual({ id: expect.any(String), title: "New", tenant: "a", notes: null, payload: {} });
    const allowed = await repository.create(entity, {
      id: "allowed",
      tenant: "a",
      payload: "{\"created\":true}",
      children: [],
    }, tenantIs("a"));
    expect(allowed?.type).toBe(entity);
    expect(allowed?.props).toMatchObject({ id: "allowed", tenant: "a", payload: { created: true } });
    expect(await repository.create(entity, { id: "denied", tenant: "b" }, tenantIs("a"))).toBeUndefined();
    expect(await repository.find(entity, { id: "denied" })).toBeUndefined();
  });

  it("casts defaults to the exact PostgreSQL types before evaluating create predicates", async () => {
    await using db = resultValue(await createPostgresDb(`
      CREATE TYPE "Review State" AS ENUM ('new', 'ready');
      CREATE TABLE reviews (
        id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
        state "Review State" DEFAULT 'new',
        history "Review State"[] DEFAULT '{new}',
        score numeric(5, 2) DEFAULT 1.239
      );
    `, {}));
    const schema = resultValue(await db.getRepository("EntitySchema").findEntitySchema());
    const repository = db.getRepository("Entity");
    const review = schema.getEntityTypeOrThrow("reviews");
    const created = await repository.create(review, { id: "one" }, () => ({
      sql: `state = 'new' AND history = '{new}' AND score = 1.24`,
      params: [],
    }));
    expect(created?.props).toMatchObject({ id: "one", state: "new", score: "1.24" });
  });

  it("returns the deleted entity only when a row is removed", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;
    const key = { id: "one" };

    expect(await repository.remove(entity, key, tenantIs("b"))).toBeUndefined();
    const removed = await repository.remove(entity, key, tenantIs("a"));
    expect(removed?.type).toBe(entity);
    expect(removed?.props).toEqual({ id: "one", title: "Original", tenant: "a", notes: null, payload: {} });
    expect(await repository.remove(entity, key)).toBeUndefined();
  });

  it("finds records with optional filters and selects permission flags with the correct parameters", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;
    const read = () => ({ sql: "true", params: [] });
    const update = tenantIs("a");
    const remove = tenantIs("b");
    const permissions = {
      read: { allowed: read, fieldAllowanceByDefault: read, fieldGroups: [] },
      update: { allowed: update, fieldAllowanceByDefault: () => ({ sql: "false", params: [] }), fieldGroups: [{ fields: ["title"], allowed: update }] },
      delete: { allowed: remove },
    };

    const found = await repository.find(entity, { id: "one" });
    expect(found?.type).toBe(entity);
    expect(found?.props).toMatchObject({ id: "one" });
    expect(await repository.find(entity, { id: "one" }, tenantIs("b"))).toBeUndefined();
    expect((await repository.find(entity, { id: "one" }, tenantIs("a"), permissions))?.props)
      .toMatchObject({ id: "one", $permissions: { read: { allowed: true, defaultFieldAllowed: true, fields: {} }, update: { allowed: true, defaultFieldAllowed: false, fields: { title: true } }, delete: false } });
    const records = await repository.list(entity, tenantIs("b"), permissions);
    expect(records[0]?.type).toBe(entity);
    expect(records.map(({ props }) => props))
      .toEqual([expect.objectContaining({ id: "two", $permissions: { read: { allowed: true, defaultFieldAllowed: true, fields: {} }, update: { allowed: false, defaultFieldAllowed: false, fields: { title: false } }, delete: true } })]);
  });
});

describe(EntityService.name + ".save", () => {
  it("keeps all enclosing key columns fixed and updates a reference that shares one", async () => {
    const db = resultValue(await createPostgresDb(`
      CREATE TABLE parents (
        tenant text, code text, payload jsonb DEFAULT '"default"'::jsonb,
        PRIMARY KEY (tenant, code)
      );
      CREATE TABLE owners (tenant text, id text, PRIMARY KEY (tenant, id));
      CREATE TABLE children (
        id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
        tenant text NOT NULL, parent_code text NOT NULL,
        owner_id text, title text DEFAULT 'New',
        FOREIGN KEY (tenant, parent_code) REFERENCES parents(tenant, code),
        FOREIGN KEY (tenant, owner_id) REFERENCES owners(tenant, id)
      );
      COMMENT ON TABLE parents IS '@embed(children via children_tenant_parent_code_fkey as children)';
      INSERT INTO parents (tenant, code) VALUES ('b', 'other');
      INSERT INTO owners VALUES ('a', 'one'), ('a', 'two'), ('b', 'one'), ('b', 'two');
      INSERT INTO children (id, tenant, parent_code, owner_id)
        VALUES ('other', 'b', 'other', 'one');
    `, {}));
    try {
      const entitySchemas = createEntitySchemaService(db);
      const schema = await entitySchemas.load();
      const repository = db.getRepository("Entity");
      const parent = schema.getEntityTypeOrThrow("parents");
      const { service, authz } = setupSaves(db, entitySchemas);
      const save = (instruction: SaveEntityInstruction) =>
        service.save(parent.name, instruction, authz);
      const child = schema.getEntityTypeOrThrow("children");
      const childData = { id: "created", tenant: "a", parent_code: "new", owner_id: "one", title: "Changed" };
      expect(child.getUpdateSchema().parse(childData)).toEqual({
        tenant: "a",
        parent_code: "new",
        owner_id: "one",
        title: "Changed",
      });
      const { foreignKey: enclosingKey } = [...parent.getEmbeddedTypes()][0];
      expect(child.getUpdateSchema(enclosingKey).parse(childData)).toEqual({
        owner_id: "one",
        title: "Changed",
      });
      const foreignKey = enclosingKey.id;
      const key = { tenant: "a", code: "new" };
      const saved = resultValue(await save({
        action: "create",
        data: key,
        children: [{ field: "children", foreignKey, operations: [{
          action: "create",
          data: { id: "created", tenant: "b", parent_code: "other", owner_id: "one" },
        }] }],
      }));
      expect(saved.type).toBe(parent);
      expect(saved.props.payload).toBe("default");
      expect(saved.props.children).toEqual([expect.objectContaining({ id: "created", tenant: "a" })]);
      const created = await repository.find(child, { id: "created" });
      expect(created?.type).toBe(child);
      expect(created?.props).toEqual({
        id: "created",
        tenant: "a",
        parent_code: "new",
        owner_id: "one",
        title: "New",
      });

      await expect(save({
        action: "update",
        key,
        data: { payload: JSON.stringify("Must roll back") },
        children: [{ field: "children", foreignKey, operations: [
          { action: "update", key: { id: "created" }, data: { title: "Changed" } },
          { action: "update", key: { id: "created" }, data: { tenant: "b", owner_id: "two" } },
        ] }],
      })).resolves.toMatchObject({ ok: false, error: { code: "immutable_key_changed", details: { field: "tenant" } } });
      expect((await repository.find(parent, key))?.props.payload).toBe("default");
      expect((await repository.find(child, { id: "created" }))?.props).toMatchObject({
        owner_id: "one",
        title: "New",
      });

      await expect(save({
        action: "update",
        key,
        children: [{ field: "children", foreignKey, operations: [
          { action: "delete", key: { id: "other" } },
        ] }],
      })).resolves.toMatchObject({ ok: false, error: { code: "embedded_record_unavailable", message: "Child: entity unavailable." } });
      expect((await repository.find(child, { id: "other" }))?.props).toMatchObject({ tenant: "b" });

      const updated = resultValue(await save({
        action: "update",
        key,
        children: [{ field: "children", foreignKey, operations: [
          { action: "update", key: { id: "created" }, data: { owner_id: "two" } },
        ] }],
      }));
      expect(updated.type).toBe(parent);
      expect(updated.props.children).toEqual([expect.objectContaining({ id: "created", owner_id: "two" })]);
      expect((await repository.find(child, { id: "created" }))?.props).toMatchObject({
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
    const { db, entity, repository } = fixture;
    const { service, authz } = setupSaves(db, createEntitySchemaService(db));
    const save = (instruction: SaveEntityInstruction) =>
      service.save(entity.name, instruction, authz);
    const [failed, saved] = await Promise.all([
      save({
        action: "create",
        data: { id: "duplicate", tenant: "b" },
      }),
      save({
        action: "create",
        data: { id: "concurrent", tenant: "a" },
      }),
    ]);
    expect(failed).toMatchObject({
      ok: false,
      error: { code: "save_entity", message: "Creating Document denied." },
    });
    expect(resultValue(saved).props).toMatchObject({ id: "concurrent" });
    expect(await repository.find(entity, { id: "duplicate" })).toBeUndefined();
    expect((await repository.find(entity, { id: "concurrent" }))?.props).toMatchObject({ tenant: "a" });
  });
});

function setupSaves(db: DbAdapter, entitySchemas: ReturnType<typeof createEntitySchemaService>) {
  const trace: ExecutionTrace = { steps: [], sql: [], authorization: [] };
  const service = new EntityService(db.withTrace(trace), entitySchemas);
  const authz = new EntityAuthorizationService(defaultSeeds.users[0], "rebac", trace, () =>
    createMongoAbility([{ action: "manage", subject: "all", conditions: { tenant: "a" } }]));
  return { service, authz };
}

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
    const schema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
    const trace: ExecutionTrace = { steps: [], sql: [], authorization: [] };
    return {
      entity: schema.getEntityTypeOrThrow("Document"),
      db,
      repository: new EntityRepository(db.withTrace(trace)),
      trace,
      async [Symbol.asyncDispose]() {
        await db.close();
      },
    };
  }
  catch (error) {
    await db.close();
    throw error;
  }
}
