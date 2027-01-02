import { invalidInput } from "../src/api/domain/errors.ts";
import type { Embedding } from "../src/app/domain.ts";
import { resultValue } from "./result-value.ts";
import { createEntitySchemaService } from "./entity-schema-service.ts";
import { createMongoAbility } from "@casl/ability";
import { describe, expect, it, vi } from "vitest";
import { createApi } from "../src/api/createApi.ts";
import { SessionService } from "../src/api/app/services/SessionService.ts";
import { EntitySchemaService } from "../src/api/app/services/EntitySchemaService.ts";
import { EntityService } from "../src/api/app/services/EntityService.ts";
import { EntityAuthorizationService } from "../src/api/app/services/EntityAuthorizationService.ts";
import { PolicyService } from "../src/api/app/services/PolicyService.ts";
import { getDefaultAbilitySource as defaultAbilitySource } from "../src/app/scenarios.ts";
import { EntitySchemaRepository } from "../src/api/infra/repositories/EntitySchemaRepository.ts";
import { PolicyRepository } from "../src/api/infra/repositories/PolicyRepository.ts";
import { EntitySchema } from "../src/api/domain/EntitySchema.ts";
import { failure, success } from "../src/api/domain/result.ts";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema.ts";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds.ts";
import * as compiler from "../src/api/app/compileAbilitySource.ts";
import type { ExecutionTrace } from "../src/api/app/trace.ts";
import { openTestDatabase } from "./postgres-db.ts";

const source = `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
export function defineAbility(user) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  can('manage', 'all');
  can('read', 'Project', { name: user.name });
  return build();
}`;

describe("Session policy caching", () => {
  it("reuses factories across identities, replacements, resets and schema changes", async () => {
    await using fixture = setup();
    const { sessions, request, compile } = fixture;
    const alice = await request("/ability");
    const noah = await request("/ability", { identity: "noah" });
    expect(await alice.response.json()).toMatchObject({ rules: expect.arrayContaining([
      { action: "read", subject: "Project", conditions: { tenantId: "tenant-1" } },
    ]) });
    expect(await noah.response.json()).toMatchObject({ rules: expect.arrayContaining([
      { action: "read", subject: "Project", conditions: { tenantId: "tenant-2" } },
    ]) });
    expect(compile).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
    compile.mockClear();

    await request("/ability", { method: "PUT", data: { source } });
    expect(compile).toHaveBeenCalledExactlyOnceWith(source);
    compile.mockClear();
    const updated = await request("/ability");
    expect(await updated.response.json()).toMatchObject({ source, isDefault: false });
    expect(updated.trace.sql).toContainEqual({
      sql: `SELECT source FROM "casl-playground".playground_policy WHERE scenario_id = $1 FOR SHARE`,
      params: ["abac"],
    });
    const warm = await request("/entities/Project", { identity: "noah" });
    expect(warm.trace.sql).toContainEqual({
      sql: `SELECT source FROM "casl-playground".playground_policy WHERE scenario_id = $1 FOR SHARE`,
      params: ["abac"],
    });

    await request("/entities/User", { method: "PUT", data: {
      action: "update",
      key: { id: "alice" },
      data: { name: "Changed" },
    } });
    const changed = await request("/ability");
    expect(await changed.response.json()).toMatchObject({ rules: expect.arrayContaining([
      { action: "read", subject: "Project", conditions: { name: "Changed" } },
    ]) });
    expect(compile).not.toHaveBeenCalled();

    const replacement = source + "\n";
    await request("/ability", { method: "PUT", data: { source: replacement } });
    expect(compile).toHaveBeenCalledExactlyOnceWith(replacement);
    compile.mockClear();
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: replacement,
      isDefault: false,
    });

    await request("/ability", { method: "PUT", data: { source: null }, status: 204 });
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: defaultAbilitySource("abac"),
      isDefault: true,
    });
    await request("/ability", { method: "PUT", data: { source } });
    expect(await (await request("/ability")).response.json()).toMatchObject({ source, isDefault: false });
    resultValue(await sessions.use("cache", ({ db, store }) =>
      createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds)));
    expect(await (await request("/ability")).response.json()).toMatchObject({ source, isDefault: false });
    await request("/reset-all", { method: "POST", status: 204 });
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: defaultAbilitySource("abac"),
      isDefault: true,
    });
    expect(compile).not.toHaveBeenCalled();
  }, 30000);

  it("resolves rolled back sources and retains their compiled factories", async () => {
    await using fixture = setup();
    const { sessions, request, compile } = fixture;
    await request("/ability", { method: "PUT", data: { source } });
    await request("/ability");
    compile.mockClear();
    const replacement = source + "\n";

    const rolledBack = await sessions.use("cache", ({ db, store }) => db.transaction(async (tx) => {
      const policy = new PolicyService(new PolicyRepository(tx), store);
      resultValue(await policy.save("abac", replacement));
      expect((await policy.load("abac")).source).toBe(replacement);
      return failure({ code: "abort_test_transaction", message: "Roll back policy update" });
    }));
    expect(rolledBack.ok).toBe(false);
    expect(await (await request("/ability")).response.json()).toMatchObject({ source, isDefault: false });
    expect(compile).toHaveBeenCalledExactlyOnceWith(replacement);
    compile.mockClear();

    await request("/ability", { method: "PUT", data: { source: replacement } });
    await request("/ability");
    expect(compile).not.toHaveBeenCalled();

    const rolledBackReset = await sessions.use("cache", ({ db, store }) => db.transaction(async (tx) => {
      const policy = new PolicyService(new PolicyRepository(tx), store);
      resultValue(await policy.save("abac", null));
      expect((await policy.load("abac")).isDefault).toBe(true);
      return failure({ code: "abort_test_transaction", message: "Roll back policy reset" });
    }));
    expect(rolledBackReset.ok).toBe(false);
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: replacement,
      isDefault: false,
    });
    expect(compile).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
    compile.mockClear();
    await request("/ability", { method: "PUT", data: { source: null }, status: 204 });
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: defaultAbilitySource("abac"),
      isDefault: true,
    });
    expect(compile).not.toHaveBeenCalled();
  });

  it("creates independent stores for each session and discards them on close", async () => {
    await using fixture = setup();
    const { sessions, request, compile } = fixture;
    await request("/ability");
    await request("/ability", { session: "other" });
    expect(compile.mock.calls).toEqual([
      [defaultAbilitySource("abac")],
      [defaultAbilitySource("abac")],
    ]);
    compile.mockClear();
    await sessions.close();
    await request("/ability");
    expect(compile).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
  });
});

describe("Session entity schema caching", () => {
  const sql = "CREATE TABLE notes (id text primary key default gen_random_uuid()::text, title text not null);";
  const seeds = { users: [{ id: "alice", name: "Alice", role: "viewer", tenantId: "tenant-1" }] };

  it("reads the schema for bootstrap but loads the active schema only when needed", async () => {
    await using fixture = setup();
    const { request, loadActiveSchema, findSchema } = fixture;

    await request("/users");
    await request("/ability");
    await request("/ability", { method: "PUT", data: { source } });
    await request("/ability", { method: "PUT", data: { source: null }, status: 204 });
    await request("/database");
    expect(loadActiveSchema).not.toHaveBeenCalled();
    expect(findSchema).toHaveBeenCalledOnce();
    findSchema.mockClear();

    await request("/entity-schema", { method: "PUT", data: { sql, seeds } });
    const reset = await request("/reset-all", { method: "POST", status: 204 });
    expect(reset.trace.sql).toEqual([]);
    expect(loadActiveSchema).not.toHaveBeenCalled();
    expect(findSchema).toHaveBeenCalledTimes(2);
    findSchema.mockClear();

    const entities = await request("/entities/Project");
    expect(entities.trace.sql.some(statement => statement.sql.includes("FROM pg_class"))).toBe(false);
    expect(loadActiveSchema).toHaveBeenCalledOnce();
    expect(findSchema).toHaveBeenCalledOnce();
    const schema = await request("/entity-schema");
    expect(schema.trace.sql).toEqual([]);
    expect(loadActiveSchema).toHaveBeenCalledTimes(2);
    expect(findSchema).toHaveBeenCalledOnce();

    await request("/users");
    await request("/ability");
    expect(loadActiveSchema).toHaveBeenCalledTimes(2);
    expect(findSchema).toHaveBeenCalledOnce();
  });

  it("shares an in-flight load across services in the same session", async () => {
    await using fixture = setup();
    const { sessions, findSchema } = fixture;
    const schema = new EntitySchema([]);

    resultValue(await sessions.use("cache", async ({ db, store }) => {
      findSchema.mockClear();
      findSchema.mockResolvedValueOnce(success(schema));
      const entitySchemaService = createEntitySchemaService(db, store);
      const first = entitySchemaService.load();
      const second = entitySchemaService.load();
      const third = createEntitySchemaService(db, store).load();
      expect(findSchema).toHaveBeenCalledOnce();

      await expect(first).resolves.toBe(schema);
      await expect(second).resolves.toBe(schema);
      await expect(third).resolves.toBe(schema);
      expect(store.get("entitySchemas", "active")).toBe(schema);
      return success(undefined);
    }));
  });

  it("retries a failed shared load", async () => {
    await using fixture = setup();
    const { sessions, findSchema } = fixture;
    const schema = new EntitySchema([]);

    resultValue(await sessions.use("cache", async ({ db, store }) => {
      findSchema.mockClear();
      findSchema.mockResolvedValueOnce(failure(invalidInput({ code: "incompatible_users_table_structure", message: "The built-in users table must retain its identity fields and primary key." })));
      findSchema.mockResolvedValueOnce(success(schema));
      const entitySchemaService = createEntitySchemaService(db, store);
      const first = entitySchemaService.load();
      const second = entitySchemaService.load();
      expect(await Promise.allSettled([first, second])).toEqual([
        { status: "rejected", reason: new Error("Cannot load entitySchema") },
        { status: "rejected", reason: new Error("Cannot load entitySchema") },
      ]);
      expect(findSchema).toHaveBeenCalledOnce();
      expect(store.get("entitySchemas", "active")).toBeUndefined();

      expect(await entitySchemaService.load()).toBe(schema);
      expect(findSchema).toHaveBeenCalledTimes(2);
      return success(undefined);
    }));
  });

  it("ignores completion of a load invalidated while pending", async () => {
    await using fixture = setup();
    const { sessions, findSchema } = fixture;
    const stale = new EntitySchema([]);
    const current = new EntitySchema([]);
    let finish!: () => void;

    resultValue(await sessions.use("cache", async ({ db, store }) => {
      findSchema.mockClear();
      findSchema.mockReturnValueOnce(new Promise((resolve) => {
        finish = () => resolve(success(stale));
      }));
      findSchema.mockResolvedValueOnce(success(current));
      const entitySchemaService = createEntitySchemaService(db, store);
      const pending = entitySchemaService.load();
      store.delete("entitySchemas", "active");
      expect(await entitySchemaService.load()).toBe(current);

      finish();
      await expect(pending).resolves.toBe(stale);
      expect(store.get("entitySchemas", "active")).toBe(current);
      expect(await entitySchemaService.load()).toBe(current);
      expect(findSchema).toHaveBeenCalledTimes(2);
      return success(undefined);
    }));
  });

  it("keeps the replacement schema when an invalidated load fails", async () => {
    await using fixture = setup();
    const { sessions, findSchema } = fixture;
    const current = new EntitySchema([]);
    let fail!: () => void;

    resultValue(await sessions.use("cache", async ({ db, store }) => {
      findSchema.mockClear();
      findSchema.mockReturnValueOnce(new Promise((_, reject) => {
        fail = () => reject(new Error("Load failed"));
      }));
      findSchema.mockResolvedValueOnce(success(current));
      const entitySchemaService = createEntitySchemaService(db, store);
      const pending = entitySchemaService.load();
      store.clear("entitySchemas");
      expect(await entitySchemaService.load()).toBe(current);

      fail();
      await expect(pending).rejects.toThrow("Load failed");
      expect(store.get("entitySchemas", "active")).toBe(current);
      expect(findSchema).toHaveBeenCalledTimes(2);
      return success(undefined);
    }));
  });

  it("reuses the schema across requests, scenarios, identities, record mutations and policy changes", async () => {
    await using fixture = setup();
    const { request, loadSchema, findSchema } = fixture;
    await request("/entity-schema");
    const schema = await loadSchema();
    const project = schema.getEntityTypeOrThrow("Project");
    const paths = project.fieldPaths();
    const validator = project.getValidationSchema();

    await request("/ability", { identity: "noah", scenario: "rbac" });
    await request("/ability", { method: "PUT", data: { source } });
    await request("/entities/User", { method: "PUT", data: {
      action: "update",
      key: { id: "alice" },
      data: { name: "Changed" },
    } });
    await request("/entities/Project");
    await request("/ability", { method: "PUT", data: { source: null }, status: 204 });

    const reused = await loadSchema();
    expect(reused).toBe(schema);
    const reusedProject = reused.getEntityTypeOrThrow("Project");
    expect(reusedProject).toBe(project);
    expect(reusedProject.fieldPaths()).toBe(paths);
    expect(reusedProject.getValidationSchema()).toBe(validator);
    expect(findSchema).toHaveBeenCalledTimes(2);
  });

  it("resolves embedded types in the owning snapshot even when root metadata is shared", () => {
    const column = (name: string) => ({
      name,
      type: { kind: "text" as const },
      postgresType: "text",
      notNull: true,
      primaryKey: name === "id" ? 1 : 0,
      defaultValue: null,
    });
    const embedding: Embedding = {
      field: "tasks",
      entityTypeName: "Task",
      table: "tasks",
      foreignKeys: [1],
    };
    const project = {
      name: "Project",
      table: "projects",
      key: ["id"],
      columns: [column("id")],
      foreignKeys: [],
      embeddings: [embedding],
    };
    const task = {
      name: "Task",
      table: "tasks",
      key: ["id"],
      foreignKeys: [{
        id: 1,
        name: "tasks_project_id_fkey",
        targetSchema: "public",
        columns: ["project_id"],
        target: "projects",
        targetColumns: ["id"],
        unique: false,
      }],
    };
    const columns = [column("id"), column("project_id")];
    const before = new EntitySchema([project, { ...task, columns: [...columns, column("title")] }]);
    const after = new EntitySchema([project, { ...task, columns: [...columns, column("summary")] }]);
    const earlier = before.getEntityTypeOrThrow("Project");
    const later = after.getEntityTypeOrThrow("Project");

    expect(earlier.metadata).toBe(later.metadata);
    expect([...earlier.getEmbeddedTypes()][0].type).toBe(before.getEntityType("Task"));
    expect([...later.getEmbeddedTypes()][0].type).toBe(after.getEntityType("Task"));
    expect(earlier.fieldPaths()).toEqual(["id", "tasks.id", "tasks.project_id", "tasks.title"]);
    expect(later.fieldPaths()).toEqual(["id", "tasks.id", "tasks.project_id", "tasks.summary"]);
  });

  it("keeps independent session schemas and loads them again after close", async () => {
    await using fixture = setup();
    const { sessions, request, loadSchema, findSchema } = fixture;
    const first = await loadSchema();
    const other = await loadSchema("other");
    expect(other).not.toBe(first);
    expect(findSchema).toHaveBeenCalledTimes(4);

    await request("/entity-schema", { method: "PUT", data: { sql, seeds } });
    const changed = await loadSchema();
    expect(changed.getEntityType("Note")).not.toBeNull();
    expect(await loadSchema("other")).toBe(other);
    expect(other.getEntityType("Note")).toBeNull();

    findSchema.mockClear();
    await sessions.close();
    expect(await loadSchema()).not.toBe(changed);
    expect(findSchema).toHaveBeenCalledTimes(2);
  });

  it("loads updated metadata after application and reset", async () => {
    await using fixture = setup();
    const { request, loadSchema, findSchema } = fixture;
    const initial = await loadSchema();
    await request("/entity-schema", { method: "PUT", data: { sql, seeds } });

    findSchema.mockClear();
    const applied = await request("/entity-schema");
    expect(await applied.response.json()).toMatchObject({
      sql,
      entities: expect.arrayContaining([expect.objectContaining({ name: "Note" })]),
    });
    const changed = await loadSchema();
    expect(changed).not.toBe(initial);
    expect(changed.getEntityType("Project")).toBeNull();
    expect(findSchema).toHaveBeenCalledOnce();

    await request("/reset-all", { method: "POST", status: 204 });
    findSchema.mockClear();
    const reset = await request("/entity-schema");
    expect(await reset.response.json()).toMatchObject({
      sql: DEFAULT_SCHEMA_SQL,
      entities: expect.arrayContaining([expect.objectContaining({ name: "Project" })]),
    });
    const restored = await loadSchema();
    expect(restored).not.toBe(changed);
    expect(restored.getEntityType("Note")).toBeNull();
    expect(findSchema).toHaveBeenCalledOnce();
  });

  it("uses the replacement schema on the next call to the same entity service", async () => {
    await using fixture = setup();
    const { sessions, loadActiveSchema, findSchema } = fixture;
    resultValue(await sessions.use("cache", async ({ db, store }) => {
      const entitySchemaService = createEntitySchemaService(db, store);
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const entities = new EntityService(db.withTrace(trace), entitySchemaService);
      const authz = new EntityAuthorizationService(
        defaultSeeds.users[0],
        "abac",
        trace,
        () => createMongoAbility([{ action: "manage", subject: "all" }]),
      );
      expect(loadActiveSchema).not.toHaveBeenCalled();
      expect(resultValue(await entities.list("Project", authz))).not.toHaveLength(0);

      resultValue(await entitySchemaService.applySchema(sql, {
        ...seeds,
        notes: [{ id: "new", title: "Replacement schema" }],
      }));
      findSchema.mockClear();
      await expect(entities.list("Project", authz))
        .resolves.toEqual(failure(invalidInput({ code: "unknown_entity_type", entityType: "Project", message: "Unknown entity type." })));
      expect(resultValue(await entities.list("Note", authz)).map(({ props }) => props))
        .toEqual([expect.objectContaining({ id: "new", title: "Replacement schema" })]);
      expect(findSchema).toHaveBeenCalledOnce();
      return success(undefined);
    }));
  });

  it("preserves the cached schema after a rejected application", async () => {
    await using fixture = setup();
    const { sessions, loadSchema } = fixture;
    const initial = await loadSchema();
    const failed = await sessions.use("cache", ({ db, store }) =>
      createEntitySchemaService(db, store).applySchema(sql, {}));
    expect(failed.ok).toBe(false);
    expect(await loadSchema()).toBe(initial);
  });

  it("reloads the original schema when a deferred constraint prevents commit", async () => {
    await using fixture = setup();
    const { sessions, loadSchema } = fixture;
    const initial = await loadSchema();
    const deferredSql = `${sql}
      ALTER TABLE notes ADD COLUMN "userId" text REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED;`;
    const deferred = await sessions.use("cache", ({ db, store }) =>
      createEntitySchemaService(db, store).applySchema(deferredSql, {
        ...seeds,
        notes: [{ title: "Invalid reference", userId: "missing" }],
      }));
    expect(deferred).toMatchObject({ ok: false, error: { message: expect.stringContaining("foreign key constraint") } });
    expect((await loadSchema()).toJSON()).toEqual(initial.toJSON());
  });

  it("saves and reads back an entity while a concurrent schema load is queued", async () => {
    await using fixture = setup();
    const result = await fixture.sessions.use("cache", async ({ db, store }) => {
      const schemas = createEntitySchemaService(db, store);
      await schemas.load();
      const entities = new EntityService(db, schemas);
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const authz = new EntityAuthorizationService(
        defaultSeeds.users[0],
        "abac",
        trace,
        () => createMongoAbility([{ action: "manage", subject: "all" }]),
      );

      const transaction = db.transaction.bind(db);
      let outsideLoad: Promise<EntitySchema> | undefined;
      using saveTransaction = vi.spyOn(db, "transaction").mockImplementationOnce(work =>
        transaction(async (tx) => {
          store.delete("entitySchemas", "active");
          outsideLoad = schemas.load();
          let timer: ReturnType<typeof setTimeout> | undefined;
          const deadline = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("Save waited for the outside schema load")), 1000);
          });
          try {
            return await Promise.race([work(tx), deadline]);
          }
          finally {
            clearTimeout(timer);
          }
        }));

      const saved = await entities.save("Project", {
        action: "update",
        key: { id: "atlas" },
        data: { name: "Saved during a schema load" },
      }, authz);
      expect(saveTransaction).toHaveBeenCalled();
      expect(await outsideLoad).toBeInstanceOf(EntitySchema);
      return saved;
    });

    expect(resultValue(result).props).toMatchObject({
      id: "atlas",
      name: "Saved during a schema load",
      $permissions: { read: { allowed: true } },
    });
  });

  it("keeps draft validation and seed generation independent of the active schema", async () => {
    await using fixture = setup();
    const { request, loadSchema, loadActiveSchema, findSchema } = fixture;
    const active = await loadSchema();
    loadActiveSchema.mockClear();
    findSchema.mockClear();

    const draft = await request("/entity-schema/validate", { method: "POST", data: { sql, seeds } });
    expect(await draft.response.json()).toMatchObject({
      entities: expect.arrayContaining([expect.objectContaining({ name: "Note" })]),
    });
    expect(draft.trace.sql).toEqual([]);
    const generated = await request("/entity-schema/generate-seeds", { method: "POST", data: { sql } });
    expect(await generated.response.json()).toHaveProperty("notes");
    expect(generated.trace.sql).toEqual([]);
    const invalid = await request("/entity-schema/validate", {
      method: "POST",
      data: { sql, seeds: {} },
      status: 400,
    });
    expect(await invalid.response.json()).toMatchObject({
      error: expect.stringContaining("Provide at least one User"),
    });
    expect(invalid.trace.sql).toEqual([]);
    expect(loadActiveSchema).not.toHaveBeenCalled();
    expect(findSchema).toHaveBeenCalledTimes(3);
    expect(await loadSchema()).toBe(active);
    expect(findSchema).toHaveBeenCalledTimes(3);
  });
});

function setup() {
  const sessions = new SessionService(openTestDatabase);
  const api = createApi("/api", sessions);
  const compile = vi.spyOn(compiler, "compileAbilitySource");
  const loadActiveSchema = vi.spyOn(EntitySchemaService.prototype, "load");
  const findSchema = vi.spyOn(EntitySchemaRepository.prototype, "findEntitySchema");

  async function loadSchema(session = "cache") {
    return resultValue(await sessions.use(session, async ({ db, store }) =>
      success(await createEntitySchemaService(db, store).load())));
  }

  async function request(path: string, options: {
    method?: string;
    data?: unknown;
    identity?: string;
    session?: string;
    scenario?: string;
    status?: number;
  } = {}) {
    const {
      method = "GET",
      data,
      identity = "alice",
      session = "cache",
      scenario = "abac",
      status = 200,
    } = options;
    const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
    const response = await api.fetch(new Request(`http://localhost/api${path}`, {
      method,
      headers: {
        "x-playground-session": session,
        "x-playground-scenario": scenario,
        "x-playground-identity": identity,
        "content-type": "application/json",
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    }), { trace });
    expect(response.status, await response.clone().text()).toBe(status);
    return { response, trace };
  }

  return {
    sessions,
    request,
    compile,
    loadSchema,
    loadActiveSchema,
    findSchema,
    async [Symbol.asyncDispose]() {
      compile.mockRestore();
      loadActiveSchema.mockRestore();
      findSchema.mockRestore();
      await sessions.close();
    },
  };
}
