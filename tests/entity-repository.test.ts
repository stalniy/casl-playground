import { describe, expect, it, vi } from "vitest";
import { createDbAdapter } from "../src/api/db/createDbAdapter";
import { createPostgresDb, quote } from "../src/api/db/postgres-schema";
import { entityRepository, type RecordPredicate } from "../src/api/repositories/entity-repository";
import { findEntitySchema } from "../src/api/repositories/entity-schema-repository";
import type { ExecutionTrace } from "../src/api/trace";

describe("Entity repository", () => {
  const tenantIs = (tenant: string): RecordPredicate => (alias, offset) => ({
    sql: `${quote(alias)}.tenant = $${offset + 1}`,
    params: [tenant],
  });

  async function setup() {
    const db = await createPostgresDb(`CREATE TABLE documents (
      id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
      title text DEFAULT 'Untitled', tenant text DEFAULT 'a',
      notes text, payload jsonb DEFAULT '{}'::jsonb
    );`, {
      documents: [
        { id: "one", title: "Original", tenant: "a" },
        { id: "two", title: "Original", tenant: "b" },
      ],
    });
    try {
      const schema = await findEntitySchema(db);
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

    expect(await repository.insert(entity, { title: "New", children: [] }))
      .toEqual({ id: expect.any(String), title: "New", tenant: "a", notes: null, payload: {} });
    expect(await repository.insert(entity, {
      id: "allowed",
      tenant: "a",
      payload: "{\"created\":true}",
      children: [],
    }, tenantIs("a"))).toMatchObject({ id: "allowed", tenant: "a", payload: { created: true } });
    expect(await repository.insert(entity, { id: "denied", tenant: "b" }, tenantIs("a"))).toBeUndefined();
    expect(await repository.find(entity, { id: "denied" })).toBeUndefined();
  });

  it("finds records with optional filters and selects permission flags with the correct parameters", async () => {
    await using fixture = await setup();
    const { entity, repository } = fixture;
    const permissions = { update: tenantIs("a"), delete: tenantIs("b") };

    expect(await repository.find(entity, { id: "one" })).toMatchObject({ id: "one" });
    expect(await repository.find(entity, { id: "one" }, tenantIs("b"))).toBeUndefined();
    expect(await repository.find(entity, { id: "one" }, tenantIs("a"), permissions))
      .toMatchObject({ id: "one", $permissions: { update: true, delete: false } });
    expect(await repository.list(entity, tenantIs("b"), permissions))
      .toEqual([expect.objectContaining({ id: "two", $permissions: { update: false, delete: true } })]);
  });
});
