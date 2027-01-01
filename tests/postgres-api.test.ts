import { accessDenied } from "../src/api/domain/errors.ts";
import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { failure, success } from "../src/api/domain/result.ts";
import { readResponse } from "../src/ui/services/client.ts";
import { createApi } from "../src/api/createApi.ts";
import { registerEntities } from "../src/api/http/routes/entities.ts";
import type { UseAuthorizedSession } from "../src/api/http/bindSession.ts";
import type { Environment } from "../src/api/http/context.ts";
import { EntitySchema } from "../src/api/domain/EntitySchema.ts";
import { projectReadableEntity } from "../src/api/app/projectReadableEntity.ts";
import { SessionService } from "../src/api/app/services/SessionService.ts";
import { DEFAULT_SCHEMA_SQL, DEFAULT_READONLY_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema.ts";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds.ts";
import { getDefaultAbilitySource as defaultAbilitySource } from "../src/app/scenarios.ts";
import type { ExecutionTrace } from "../src/api/app/trace.ts";
import type { EmbeddedEntitySaveInstruction, EntityTypeMetadata } from "../src/app/domain.ts";
import { resultValue } from "./result-value.ts";
import { openTestDatabase } from "./postgres-db.ts";

describe("PostgreSQL API", () => {
  describe("schema SQL containing DROP", () => {
    it.each([
      "DROP TABLE users;",
      "DROP SCHEMA \"casl-playground\" CASCADE;",
      "DROP TABLE \"casl-playground\".playground_policy;",
      `
        CREATE TABLE notes (code text primary key);
        /* outer /* nested */ comment */
        DrOp TABLE notes;
      `,
      `
        CREATE TABLE notes (code text primary key, title text);
        ALTER TABLE notes DROP COLUMN title;
      `,
    ])("rejects %s without changing existing schema or data", async (sql) => {
      await using fixture = setup(new SessionService(openTestDatabase));
      const request = schemaRequests(fixture.sessions);
      const before = await (await request("/entity-schema")).json();
      const users = await (await request("/users")).json();

      const response = await request("/entity-schema", "PUT", { sql, seeds: defaultSeeds });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ kind: "invalid", error: expect.stringContaining("DROP") });
      expect(await (await request("/entity-schema")).json()).toEqual(before);
      expect(await (await request("/users")).json()).toEqual(users);
    });

    it.each([
      { path: "/entity-schema/validate", data: { sql: "DROP TABLE users;", seeds: defaultSeeds } },
      { path: "/entity-schema/generate-seeds", data: { sql: "DROP TABLE users;" } },
    ])(
      "rejects DROP before executing schema SQL at $path",
      async ({ path, data }) => {
        await using fixture = setup(new SessionService(openTestDatabase));
        const request = schemaRequests(fixture.sessions);
        const response = await request(path, "POST", data);

        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ kind: "invalid", error: expect.stringContaining("DROP") });
      },
    );

    it("allows quoted and commented text and replaces the user schema without clearing policies", async () => {
      await using fixture = setup(new SessionService(openTestDatabase));
      const request = schemaRequests(fixture.sessions);
      const source = `${defaultAbilitySource("abac")}\n// Saved policy`;
      expect((await request("/ability", "PUT", { source })).status).toBe(200);
      const sql = String.raw`
        -- DROP TABLE users;
        /* DROP /* nested DROP */ DROP */
        CREATE TABLE "DROP" (drop_reason text primary key, reason$drop text);
        COMMENT ON TABLE "DROP" IS 'Don''t DROP this table';
        COMMENT ON COLUMN "DROP".drop_reason IS $tag$DROP with 'quotes'$tag$;
        COMMENT ON COLUMN "DROP".reason$drop IS E'prefix'
          'Don\'t DROP this column';
      `;
      const data = { sql, seeds: { users: defaultSeeds.users, DROP: [{ drop_reason: "example" }] } };

      expect((await request("/entity-schema/validate", "POST", data)).status).toBe(200);
      expect((await request("/entity-schema", "PUT", data)).status).toBe(200);
      const schema = await (await request("/entity-schema")).json() as { entities: EntityTypeMetadata[] };
      expect(schema.entities.map(entity => entity.table)).toEqual(["DROP", "users"]);
      expect(await (await request("/ability")).json()).toMatchObject({ source, isDefault: false });
    });
  });

  it("creates records with database-generated and user-supplied primary keys", async () => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const request = schemaRequests(fixture.sessions);
    const sql = `
      CREATE TABLE notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
      CREATE TABLE tickets (number serial PRIMARY KEY);
      CREATE TABLE jobs (id integer GENERATED ALWAYS AS IDENTITY (START WITH 10) PRIMARY KEY);
      CREATE TABLE labels (id text PRIMARY KEY);
    `;
    const applied = await request("/entity-schema", "PUT", { sql, seeds: { users: defaultSeeds.users } });
    expect(applied.status, await applied.clone().text()).toBe(200);
    const policy = await request("/ability", "PUT", { source: `
      import { AbilityBuilder, createMongoAbility } from "@casl/ability";
      export function defineAbility() {
        const { can, build } = new AbilityBuilder(createMongoAbility);
        can("manage", ["Note", "Ticket", "Label"]);
        can("read", "Job");
        can("create", "Job", { id: 10 });
        return build();
      }
    ` });
    expect(policy.status, await policy.clone().text()).toBe(200);

    const note = await request("/entities/notes", "PUT", { action: "create" });
    expect(note.status, await note.clone().text()).toBe(200);
    expect(await note.json()).toMatchObject({ id: expect.stringMatching(/^[a-f0-9-]{36}$/) });

    const ticket = await request("/entities/tickets", "PUT", { action: "create" });
    expect(ticket.status, await ticket.clone().text()).toBe(200);
    expect(await ticket.json()).toMatchObject({ number: 1 });

    const wrongJob = await request("/entities/jobs", "PUT", { action: "create", data: { id: 10 } });
    expect(wrongJob.status, await wrongJob.clone().text()).toBe(400);
    expect(await wrongJob.json()).toMatchObject({ code: "entity_save_rejected", error: expect.stringContaining("cannot insert a non-DEFAULT value") });
    const job = await request("/entities/jobs", "PUT", { action: "create" });
    expect(job.status, await job.clone().text()).toBe(200);
    expect(await job.json()).toMatchObject({ id: 10 });
    expect((await request("/entities/jobs", "PUT", { action: "create" })).status).toBe(403);

    const missing = await request("/entities/labels", "PUT", { action: "create" });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ code: "entity_save_rejected", error: expect.stringContaining("null value in column \"id\"") });
    const label = { action: "create", data: { id: "urgent" } };
    const created = await request("/entities/labels", "PUT", label);
    expect(created.status, await created.clone().text()).toBe(200);
    expect(await created.json()).toMatchObject({ id: "urgent" });
    const duplicate = await request("/entities/labels", "PUT", label);
    expect(duplicate.status).toBe(400);
    expect(await duplicate.json()).toMatchObject({ code: "entity_save_rejected", error: expect.stringContaining("duplicate key") });
  });

  it("returns normalized column types without server-only column details", async () => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const request = schemaRequests(fixture.sessions);
    const sql = `
      CREATE TYPE priority AS ENUM ('normal', 'urgent');
      CREATE TABLE samples (
        code integer PRIMARY KEY,
        level priority,
        history priority[],
        label text CHECK (label IN ('one', 'two'))
      );
    `;
    const applied = await request("/entity-schema", "PUT", { sql, seeds: { users: defaultSeeds.users } });
    expect(applied.status, await applied.clone().text()).toBe(200);

    const schema = await (await request("/entity-schema")).json() as { entities: EntityTypeMetadata[] };
    const columns = schema.entities.find(entity => entity.table === "samples")!.columns;
    expect(columns.map(column => [column.name, column.type])).toEqual([
      ["code", { kind: "integer", bits: 32 }],
      ["level", { kind: "enum", values: ["normal", "urgent"] }],
      ["history", { kind: "array", element: { kind: "enum", values: ["normal", "urgent"] } }],
      ["label", { kind: "text" }],
    ]);
    for (const column of columns) {
      expect(column).not.toHaveProperty("postgresType");
      expect(column).not.toHaveProperty("seedChoices");
      expect(column).not.toHaveProperty("enumValues");
    }
  });

  it.each([
    ["POST", "/entity-schema/validate", `CREATE SCHEMA "casl-playground";`],
    ["PUT", "/entity-schema", `CREATE SCHEMA IF NOT EXISTS "casl-playground";`],
  ])("returns a reserved schema diagnostic for %s %s", async (method, path, sql) => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const api = createApi("/api", fixture.sessions);
    const response = await api.fetch(new Request(`http://localhost/api${path}`, {
      method,
      headers: {
        "x-playground-session": "reserved-schema",
        "x-playground-scenario": "abac",
        "x-playground-identity": "alice",
        "content-type": "application/json",
      },
      body: JSON.stringify({ sql, seeds: { users: defaultSeeds.users } }),
    }), { trace: { sql: [], steps: [], authorization: [] } });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: `"casl-playground" is a reserved schema name.`,
      kind: "invalid",
      code: "reserved_schema_name",
    });
  });

  it("loads and traces the acting user only for authorized requests", async () => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const api = createApi("/api", fixture.sessions);
    const request = async (path: string, method: string, identity: string, data?: unknown) => {
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const response = await api.fetch(new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "acting-user",
          "x-playground-scenario": "abac",
          "x-playground-identity": identity,
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }), { trace });
      return { response, trace };
    };
    const source = "export function defineAbility() { throw new Error('Evaluation failed'); }";
    const identityLookup = `SELECT id, name, role, "tenantId" FROM users WHERE id = $1`;
    for (const [path, method, status, data] of [
      ["/ability", "PUT", 200, { source }],
      ["/users", "GET", 200],
      ["/entity-schema", "GET", 200],
      ["/ability", "PUT", 204, { source: null }],
    ] as const) {
      const { response, trace } = await request(path, method, "unknown", data);
      expect(response.status).toBe(status);
      expect(trace.sql.map(statement => statement.sql)).not.toContain(identityLookup);
      expect(trace.sql.map(statement => statement.sql)).not.toContain(
        `SELECT source FROM "casl-playground".playground_policy WHERE scenario_id = $1 FOR SHARE`,
      );
      expect(trace.steps.filter(step => step.kind === "identity")).toEqual([]);
      expect(trace.authorization).toEqual([]);
    }

    const unknown = await request("/entities/Project", "GET", "unknown");
    expect(unknown.response.status).toBe(400);
    expect(await unknown.response.json()).toEqual({ error: "Unknown simulated identity.", kind: "invalid", code: "unknown_identity" });
    expect(unknown.trace.steps).toEqual([
      { kind: "sql", statement: expect.objectContaining({ sql: identityLookup, params: ["unknown"] }) },
      { kind: "identity", requested: "unknown", user: null },
    ]);

    const authorized = await request("/entities/Project", "GET", "alice");
    expect(authorized.response.status).toBe(200);
    expect(authorized.trace.steps.slice(0, 2)).toEqual([
      { kind: "sql", statement: expect.objectContaining({ sql: identityLookup, params: ["alice"] }) },
      { kind: "identity", requested: "alice", user: expect.objectContaining({ id: "alice" }) },
    ]);
    expect(authorized.trace.authorization).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "sql-filter", action: "read", subject: "Project", params: ["tenant-1"] }),
    ]));
  });

  it.each([
    ["export function defineAbility() { throw new Error('Evaluation failed'); }", "Evaluation failed"],
    ["export function defineAbility() { return {}; }", "The ability definition must return a CASL ability."],
    ["export function defineAbility() { throw 'Evaluation failed'; }", "Evaluation failed"],
  ])("returns the source and evaluation error for an invalid ability and accepts a replacement (%s)", async (source, error) => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const api = createApi("/api", fixture.sessions);
    const request = (path: string, method = "GET", data?: unknown) => api.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "invalid-ability",
          "x-playground-scenario": "abac",
          "x-playground-identity": "alice",
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      { trace: { sql: [], steps: [], authorization: [] } },
    );

    expect((await request("/ability", "PUT", { source })).status).toBe(200);
    const ability = await request("/ability");
    expect(ability.status).toBe(200);
    expect(await ability.json()).toEqual({
      source,
      isDefault: false,
      rules: [],
      rulesEvaluationError: error,
    });
    const entities = await request("/entities/Project");
    expect(entities.status).toBe(500);
    expect(await entities.json()).toEqual({ error: `Playground database request failed. ${error}` });
    expect((await request("/users")).status).toBe(200);
    expect((await request("/entity-schema")).status).toBe(200);

    const replacement = defaultAbilitySource("abac");
    expect((await request("/ability", "PUT", { source: replacement })).status).toBe(200);
    const recovered = await request("/ability");
    expect(recovered.status).toBe(200);
    expect(await recovered.json()).toEqual({
      source: replacement,
      isDefault: false,
      rules: expect.any(Array),
    });
  });

  it("returns 500 for a persisted source that cannot compile and allows restoring the default", async () => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const { sessions } = fixture;
    const api = createApi("/api", sessions);
    resultValue(await sessions.use("invalid-persisted-ability", async ({ db }) =>
      success(await db.query(`UPDATE "casl-playground".playground_policy SET source = $2 WHERE scenario_id = $1`, [
        "abac",
        "export function rulesFor() {}",
      ]))));
    const request = (method = "GET", data?: unknown) => api.fetch(
      new Request("http://localhost/api/ability", {
        method,
        headers: {
          "x-playground-session": "invalid-persisted-ability",
          "x-playground-scenario": "abac",
          "x-playground-identity": "alice",
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      { trace: { sql: [], steps: [], authorization: [] } },
    );

    const invalid = await request();
    expect(invalid.status).toBe(500);
    expect(await invalid.json()).toEqual({
      error: "Playground database request failed. Keep the exported function named defineAbility.",
    });
    const invalidUpload = await request("PUT", { source: "export function defineAbility( {" });
    expect(invalidUpload.status).toBe(400);
    expect(await invalidUpload.json()).toEqual({ error: "Invalid ability source", kind: "invalid", code: "invalid_ability_source" });
    expect((await request("PUT")).status).toBe(400);
    expect((await request("DELETE")).status).toBe(404);
    expect((await request("PUT", { source: null })).status).toBe(204);
    const { rows } = resultValue(await sessions.use("invalid-persisted-ability", async ({ db }) =>
      success(await db.query(`SELECT source FROM "casl-playground".playground_policy WHERE scenario_id = 'abac'`))));
    expect(rows).toEqual([{ source: null }]);
    const restored = await request();
    expect(restored.status).toBe(200);
    expect(await restored.json()).toEqual({
      source: defaultAbilitySource("abac"),
      isDefault: true,
      rules: expect.any(Array),
    });
  });

  it("enforces conditional collection grants and denials atomically over HTTP", async () => {
    const sessions = new SessionService(openTestDatabase);
    const api = createApi("/api", sessions);
    const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
    const request = (path: string, method = "GET", data?: unknown) => api.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "collection-permissions",
          "x-playground-scenario": "rebac",
          "x-playground-identity": "alice",
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      { trace },
    );
    try {
      const policy = await request("/ability", "PUT", { source: `
        import { AbilityBuilder, createMongoAbility } from "@casl/ability";
        export function defineAbility() {
          const { can, cannot, build } = new AbilityBuilder(createMongoAbility);
          can("read", "Project");
          can("update", "Project", "name");
          can("update", "Project", "members.*", { status: "active" });
          cannot("update", "Project", "members", { tenantId: "tenant-1" });
          can("update", "Project", "members", { id: "atlas" });
          cannot("update", "Project", "members.role", { id: "atlas" });
          return build();
        }
      ` });
      expect(policy.status, await policy.clone().text()).toBe(200);
      const entitySchema = await (await request("/entity-schema")).json() as { entities: EntityTypeMetadata[] };
      const foreignKey = entitySchema.entities.find(entity => entity.name === "Project")!.embeddings![0].foreignKeys[0];
      const get = async (id: string) => {
        const response = await request(`/entities/Project/${encodeURIComponent(JSON.stringify({ id }))}`);
        expect(response.status).toBe(200);
        return response.json();
      };
      const save = (id: string, operations: EmbeddedEntitySaveInstruction[], name?: string) => request("/entities/Project", "PUT", {
        action: "update",
        key: { id },
        ...(name ? { data: { name } } : {}),
        children: [{ field: "members", foreignKey, operations }],
      });
      const atlas = await get("atlas");
      const beacon = await get("beacon");
      expect(atlas.$permissions.update.fields).toMatchObject({ "members": true, "members.role": false });
      expect(beacon.$permissions.update.fields).toMatchObject({ "members": false, "members.role": true });
      const add = { action: "create" as const, data: { userId: "eli" } };
      const edit = { action: "update" as const, key: { userId: "alice", projectId: "atlas" }, data: { role: "viewer" } };
      expect((await save("atlas", [add, edit], "Denied name")).status).toBe(403);
      expect(await get("atlas")).toEqual(atlas);
      expect((await save("atlas", [{ ...add, data: { ...add.data, role: "viewer" } }])).status).toBe(403);
      expect((await save("beacon", [{ action: "delete", key: { userId: "maya", projectId: "beacon" } }], "Denied name")).status).toBe(403);
      expect(await get("beacon")).toEqual(beacon);
      expect((await save("studio", [add])).status).toBe(403);
      const added = await save("atlas", [add]);
      expect(added.status, await added.clone().text()).toBe(200);
      expect((await added.json()).members).toEqual(expect.arrayContaining([expect.objectContaining({ userId: "eli" })]));
      const removed = await save("atlas", [{ action: "delete", key: { userId: "eli", projectId: "atlas" } }]);
      expect(removed.status, await removed.clone().text()).toBe(200);
      expect((await removed.json()).members).toEqual(atlas.members);
      const updated = await save("beacon", [{ action: "update", key: { userId: "maya", projectId: "beacon" }, data: { role: "viewer" } }]);
      expect(updated.status, await updated.clone().text()).toBe(200);
      expect((await updated.json()).members).toEqual([expect.objectContaining({ role: "viewer" })]);
    }
    finally {
      await sessions.close();
    }
  });

  it("returns validation errors for incomplete record keys and foreign-key-blocked deletions", async () => {
    const sessions = new SessionService(openTestDatabase);
    const api = createApi("/api", sessions);
    const request = (path: string, method = "GET", data?: unknown) => api.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "invalid-key",
          "x-playground-scenario": "abac",
          "x-playground-identity": "eli",
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      { trace: { sql: [], steps: [], authorization: [] } },
    );
    try {
      const unknown = await request("/entities/Unknown");
      expect(unknown.status).toBe(400);
      expect(await unknown.json()).toEqual({ error: "Unknown entity type.", kind: "invalid", code: "unknown_entity_type" });
      for (const method of ["GET", "DELETE"]) {
        const missing = await request(`/entities/Workspace/${encodeURIComponent("{}")}`, method);
        expect(missing.status).toBe(400);
        expect(await missing.json()).toEqual({ error: "Missing record key.", kind: "invalid", code: "incomplete_entity_key" });
      }
      const missingUpdate = await request("/entities/Workspace", "PUT", { action: "update", key: {} });
      expect(missingUpdate.status).toBe(400);
      expect(await missingUpdate.json()).toEqual({ error: "Missing record key.", kind: "invalid", code: "incomplete_entity_key" });
      const absent = await request(`/entities/Workspace/${encodeURIComponent(JSON.stringify({ id: "absent" }))}`, "DELETE");
      expect(absent.status).toBe(404);
      expect(await absent.json()).toEqual({ error: "Entity Workspace has not been found.", kind: "not-found", code: "entity" });
      const path = `/entities/Workspace/${encodeURIComponent(JSON.stringify({ id: "platform" }))}`;
      const before = await (await request(path)).json();
      const blocked = await request(path, "DELETE");
      expect(blocked.status).toBe(400);
      expect(await blocked.json()).toEqual({ error: expect.stringContaining("foreign key constraint"), kind: "invalid", code: "delete_blocked_by_reference" });
      expect(await (await request(path)).json()).toEqual(before);
      resultValue(await sessions.use("invalid-key", async ({ db }) =>
        success(await db.exec(`ALTER TABLE projects ALTER CONSTRAINT "projects_workspaceId_fkey" DEFERRABLE INITIALLY DEFERRED`))));
      const deferred = await request(path, "DELETE");
      expect(deferred.status).toBe(400);
      expect(await deferred.json()).toEqual({ error: expect.stringContaining("foreign key constraint"), kind: "invalid", code: "delete_blocked_by_reference" });
      expect(await (await request(path)).json()).toEqual(before);
    }
    finally {
      await sessions.close();
    }
  });

  it("returns 500 and rolls back an aggregate when an unexpected database error occurs", async () => {
    const sessions = new SessionService(openTestDatabase);
    const api = createApi("/api", sessions);
    const request = (path: string, method = "GET", data?: unknown) => api.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "unexpected-save",
          "x-playground-scenario": "abac",
          "x-playground-identity": "eli",
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      { trace: { sql: [], steps: [], authorization: [] } },
    );
    try {
      resultValue(await sessions.use("unexpected-save", async ({ db }) => {
        await db.exec(`
          CREATE FUNCTION fail_membership() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            RAISE EXCEPTION 'Unexpected membership error' USING ERRCODE = 'XX000';
          END;
          $$;
          CREATE TRIGGER fail_membership BEFORE INSERT ON project_memberships
          FOR EACH ROW EXECUTE FUNCTION fail_membership();
        `);
        return success(undefined);
      }));
      const entitySchema = await (await request("/entity-schema")).json() as { entities: EntityTypeMetadata[] };
      const foreignKey = entitySchema.entities.find(entity => entity.name === "Project")!.embeddings![0].foreignKeys[0];
      const path = `/entities/Project/${encodeURIComponent(JSON.stringify({ id: "atlas" }))}`;
      const before = await (await request(path)).json();
      const failed = await request("/entities/Project", "PUT", {
        action: "update",
        key: { id: "atlas" },
        data: { name: "Must roll back" },
        children: [{ field: "members", foreignKey, operations: [
          { action: "create", data: { userId: "eli" } },
        ] }],
      });
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({
        error: "Playground database request failed. Unexpected membership error",
      });
      expect(await (await request(path)).json()).toEqual(before);
    }
    finally {
      await sessions.close();
    }
  });

  it.each([new Error("Database unavailable"), "Database unavailable"])("returns 500 when an entity schema application fails unexpectedly: %s", async (error) => {
    await using fixture = setup(new SessionService(vi.fn().mockRejectedValue(error)));
    const { sessions } = fixture;
    const api = createApi("/api", sessions);
    const response = await api.fetch(new Request("http://localhost/api/entity-schema", {
      method: "PUT",
      headers: {
        "x-playground-session": "unexpected-entity-schema",
        "x-playground-scenario": "abac",
        "x-playground-identity": "eli",
        "content-type": "application/json",
      },
      body: JSON.stringify({ sql: DEFAULT_SCHEMA_SQL, seeds: {} }),
    }), { trace: { sql: [], steps: [], authorization: [] } });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Playground database request failed. Database unavailable" });
  });

  it("serializes projected single embedded records and readable null embeddings", async () => {
    const column = (name: string) => ({
      name,
      type: { kind: "text" as const },
      postgresType: "text",
      notNull: false,
      primaryKey: 0,
      defaultValue: null,
    });
    const projectId = column("id");
    const userId = column("id");
    const userName = column("name");
    const entitySchema = new EntitySchema([
      {
        name: "Project",
        table: "projects",
        key: ["id"],
        columns: [projectId],
        foreignKeys: [],
        embeddings: [{ field: "owner", entityTypeName: "User", table: "users", foreignKeys: [1] }],
      },
      {
        name: "User",
        table: "users",
        key: ["id"],
        columns: [userId, userName],
        foreignKeys: [{ id: 1, name: "users_project_fkey", columns: ["id"], target: "projects", targetSchema: "public", targetColumns: ["id"], unique: true }],
      },
    ]);
    const permissions = (ownerReadable: boolean) => ({
      read: {
        allowed: true,
        defaultFieldAllowed: false,
        fields: { "id": true, "owner.name": ownerReadable },
      },
      update: { allowed: false, defaultFieldAllowed: false, fields: {} },
      delete: false,
    });
    const owner = { id: "alice", name: "Alice" };
    const rows = [
      { id: "a", owner, $permissions: permissions(true) },
      { id: "b", owner: null, $permissions: permissions(true) },
      { id: "c", owner, $permissions: permissions(false) },
    ];
    const api = new Hono<Environment>();
    const type = entitySchema.getEntityTypeOrThrow("Project");
    registerEntities(api, async (_, work) => work({
      entitiesService: {
        list: async () => success(rows.map(props => projectReadableEntity({ type, props }))),
      },
    } as unknown as Parameters<typeof work>[0]));
    const response = await api.request("/entities/Project");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { id: "a", owner: { name: "Alice" }, $permissions: permissions(true) },
      { id: "b", owner: null, $permissions: permissions(true) },
      { id: "c", $permissions: permissions(false) },
    ]);
  });

  it("validates action-specific keys for root and embedded save operations", async () => {
    const api = new Hono<Environment>();
    const sessionEntered = vi.fn();
    const useAuthorized: UseAuthorizedSession = async (_, work) => {
      sessionEntered();
      return work({
        entitiesService: {
          get: async () => failure(accessDenied({ code: "read_entity", phase: "lookup", message: "Reading Project denied." })),
          save: async () => failure(accessDenied({ code: "save_entity", action: "create", message: "Creating Project denied." })),
        },
      } as unknown as Parameters<typeof work>[0]);
    };
    registerEntities(api, useAuthorized);
    const save = (draft: unknown) => api.request("/entities/Project", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draft),
    });
    const malformed = await api.request("/entities/Project", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "Expected a JSON body.", kind: "invalid", code: "invalid_json" });
    const deletion = { action: "delete", key: { id: "atlas" } };
    expect((await save(deletion)).status).toBe(400);
    for (const invalid of [{ action: "create", key: { id: "atlas" } }, { action: "update" }]) {
      expect((await save(invalid)).status).toBe(400);
      expect((await save({
        action: "update",
        key: { id: "atlas" },
        children: [{ field: "members", foreignKey: 1, operations: [invalid] }],
      })).status).toBe(400);
    }
    expect(sessionEntered).not.toHaveBeenCalled();
    expect((await save({ action: "create", data: { id: "atlas" } })).status).toBe(403);
    const update = {
      action: "update",
      key: { id: "atlas" },
      children: [{ field: "members", foreignKey: 1, operations: [deletion] }],
    };
    expect((await save(update)).status).toBe(403);
    expect(sessionEntered).toHaveBeenCalledTimes(2);
  });

  it("runs PostgreSQL requests and restores the exported SQL", async () => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const { sessions } = fixture;
    const api = createApi("/api", sessions);
    const request = async (path: string, method = "GET", data?: unknown, identity = "eli") => {
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      return api.fetch(
        new Request(`http://localhost/api${path}`, {
          method,
          headers: {
            "x-playground-session": "test",
            "x-playground-scenario": "abac",
            "x-playground-identity": identity,
            "content-type": "application/json",
          },
          ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        }),
        { trace },
      );
    };
    const list = await request("/entities/Project");
    expect(list.status, await list.clone().text()).toBe(200);
    expect(await list.json()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "atlas" })]),
    );
    const users = await (await request("/entities/User")).json();
    expect(users).toEqual(expect.arrayContaining([expect.objectContaining({ id: "alice" })]));
    const actingUserPath = `/entities/users/${encodeURIComponent(JSON.stringify({ id: "eli" }))}`;
    const protectedUser = await request(actingUserPath, "DELETE");
    expect(protectedUser.status).toBe(403);
    expect(await protectedUser.json()).toEqual({ error: "Deleting User denied.", kind: "denied", code: "delete_entity" });
    expect((await request(actingUserPath)).status).toBe(200);
    expect(await (await request("/entities/users")).json()).toEqual(users);
    const directory = await request("/users", "GET", undefined, "unknown");
    expect(directory.status).toBe(200);
    expect(await directory.json()).toEqual({
      users: expect.arrayContaining([expect.objectContaining({ id: "alice" })]),
      tenants: ["tenant-1", "tenant-2"],
    });

    const entitySchemaResult = await request("/entity-schema", "GET", undefined, "unknown");
    expect(entitySchemaResult.status, await entitySchemaResult.clone().text()).toBe(200);

    expect(await entitySchemaResult.json()).toMatchObject({
      sql: DEFAULT_SCHEMA_SQL,
      readonlySql: DEFAULT_READONLY_SCHEMA_SQL,
    });

    const abilityResult = await request("/ability", "GET", undefined, "unknown");
    expect(abilityResult.status, await abilityResult.clone().text()).toBe(400);

    const abilityResult2 = await request("/ability", "GET", undefined, "alice");
    expect(abilityResult2.status, await abilityResult2.clone().text()).toBe(200);

    const unknownIdentity = await request("/entities/Project", "GET", undefined, "unknown");
    expect(unknownIdentity.status).toBe(400);
    expect(await unknownIdentity.json()).toEqual({ error: "Unknown simulated identity.", kind: "invalid", code: "unknown_identity" });
    const created = await request("/entities/Workspace", "PUT", {
      action: "create",
      data: {
        name: "New",
      },
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const createdWorkspace = await created.json();
    expect(createdWorkspace.tenantId).toBe("tenant-1");
    const generated = createdWorkspace.id;
    expect(generated).toMatch(/^[a-f0-9-]{36}$/);
    const explicit = await request("/entities/Workspace", "PUT", {
      action: "create",
      data: {
        id: "named",
        name: "Named",
        tenantId: "tenant-1",
      },
    });
    expect(explicit.status).toBe(200);
    expect((await explicit.json()).id).toBe("named");
    const duplicate = await request("/entities/Workspace", "PUT", {
      action: "create",
      data: {
        id: "named",
        name: "Duplicate",
        tenantId: "tenant-1",
      },
    });
    expect(duplicate.status).toBe(400);
    const key = encodeURIComponent(JSON.stringify({ id: generated }));
    expect(
      (
        await request("/entities/Workspace", "PUT", {
          action: "update",
          key: { id: generated },
          data: {
            id: "changed",
            name: "Changed",
          },
        })
      ).status,
    ).toBe(400);
    expect(
      await (await request(`/entities/Workspace/${key}`)).json(),
    ).toMatchObject({ name: "New" });
    resultValue(await sessions.use("test", async ({ db }) =>
      success(await db.query("SET application_name = 'playground-test'"))));
    const dump = await request("/database", "GET", undefined, "unknown");
    expect(dump.status).toBe(200);
    expect(dump.headers.get("content-type")).toContain("application/sql");
    resultValue(await sessions.use("test", async ({ db }) => {
      expect((await db.query("SHOW application_name")).rows)
        .toEqual([{ application_name: "playground-test" }]);
      expect((await db.query("SHOW row_security")).rows).toEqual([{ row_security: "on" }]);
      return success(undefined);
    }));
    const afterExport = await request("/entities/Workspace", "PUT", {
      action: "create",
      data: {
        id: "after-export",
        name: "After export",
        tenantId: "tenant-1",
      },
    });
    expect(afterExport.status, await afterExport.clone().text()).toBe(200);
    const deniedDelete = await request(`/entities/Workspace/${key}`, "DELETE", undefined, "maya");
    expect(deniedDelete.status).toBe(403);
    expect(await deniedDelete.json()).toEqual({ error: "Deleting Workspace denied.", kind: "denied", code: "delete_entity" });
    const deleted = await request(`/entities/Workspace/${key}`, "DELETE");
    expect(deleted.status).toBe(204);
    expect(await deleted.clone().text()).toBe("");
    expect(await readResponse<void>(deleted)).toBeUndefined();
    expect((await request(`/entities/Workspace/${key}`)).status).toBe(403);
    const { PGlite } = await import("@electric-sql/pglite");
    const db = await PGlite.create();
    try {
      const sql = await dump.text();
      expect(dump.headers.get("content-length")).toBe(String(new TextEncoder().encode(sql).byteLength));
      await db.exec(sql);
      expect((await db.query("SELECT * FROM workspaces")).rows).toHaveLength(5);
    }
    finally {
      await db.close();
    }
  }, 30000);

  it("runs tenant and relationship predicates using PostgreSQL", async () => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const { sessions } = fixture;
    const api = createApi("/api", sessions);
    for (const scenario of ["abac", "rebac"]) {
      const request = (query = "") => api.fetch(
        new Request(`http://localhost/api/entities/projects${query}`, {
          headers: {
            "x-playground-session": "test",
            "x-playground-scenario": scenario,
            "x-playground-identity": "alice",
          },
        }),
        { trace: { sql: [], steps: [], authorization: [] } },
      );
      const result = await request();
      expect(result.status, await result.clone().text()).toBe(200);
      expect((await result.json()).map((row: { id: string }) => row.id)).toEqual([
        "atlas",
        "beacon",
        "studio",
      ]);
      const filtered = await request("?filters.key=atlas,beacon,orbit-launch,missing");
      expect(filtered.status, await filtered.clone().text()).toBe(200);
      expect(await filtered.json()).toEqual([
        expect.objectContaining({ id: "atlas", $permissions: expect.objectContaining({ update: expect.objectContaining({ allowed: true }), delete: false }) }),
        expect.objectContaining({
          id: "beacon",
          $permissions: expect.objectContaining({
            update: expect.objectContaining({ allowed: scenario === "abac" }),
            delete: false,
          }),
        }),
      ]);
      const unmatched = await request("?filters.key=missing");
      expect(unmatched.status).toBe(200);
      expect(await unmatched.json()).toEqual([]);
      const byColumns = await request("?filters.key=atlas,studio&filters.status=active");
      expect(byColumns.status, await byColumns.clone().text()).toBe(200);
      expect(await byColumns.json()).toEqual([expect.objectContaining({ id: "atlas" })]);
      expect((await request("?filters.unknown=anything")).status).toBe(400);
    }
    const updateTrace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
    const updated = await api.fetch(
      new Request("http://localhost/api/entities/projects", {
        method: "PUT",
        headers: {
          "x-playground-session": "test",
          "x-playground-scenario": "rebac",
          "x-playground-identity": "alice",
          "content-type": "application/json",
        },
        body: JSON.stringify({ action: "update", key: { id: "atlas" }, data: { name: "Allowed" } }),
      }),
      { trace: updateTrace },
    );
    expect(updated.status, await updated.clone().text()).toBe(200);
    expect(updateTrace.authorization.filter(check => check.stage === "type")).toEqual([
      expect.objectContaining({ action: "read", allowed: true }),
      expect.objectContaining({ action: "update", allowed: true }),
      expect.objectContaining({ action: "read", allowed: true }),
    ]);
    const updateChecks = updateTrace.authorization.slice(
      updateTrace.authorization.findIndex(check => check.stage === "type" && check.action === "update"),
    );
    expect(updateChecks.slice(1, 5).every(check => check.stage === "sql-filter")).toBe(true);
    expect(updateChecks.slice(0, 5).map(check => check.action))
      .toEqual(["update", "update", "update", "update", "update"]);
    expect(updateTrace.sql.some(statement => statement.sql.startsWith("WITH \"__proposed\" AS"))).toBe(true);
    expect(await updated.json()).toMatchObject({ id: "atlas", name: "Allowed" });
  }, 30000);

  it("returns only readable fields and SQL-computed grants from list, get and save", async () => {
    await using fixture = setup(new SessionService(openTestDatabase));
    const { sessions } = fixture;
    const api = createApi("/api", sessions);
    const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
    const request = (path: string, method = "GET", data?: unknown) => api.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "field-permissions",
          "x-playground-scenario": "rebac",
          "x-playground-identity": "alice",
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      { trace },
    );
    const policy = await request("/ability", "PUT", { source: `
      import { AbilityBuilder, createMongoAbility } from "@casl/ability";
      export function defineAbility(user) {
        const { can, cannot, build } = new AbilityBuilder(createMongoAbility);
        can("read", "Project", ["id", "name"]);
        can("read", "Project", "members.*", { memberships: { $elemMatch: { userId: user.id } } });
        cannot("read", "Project", ["members.tenantId", "members.projectId", "members.userId"]);
        cannot("read", "Project", "name", { status: "planning" });
        cannot("read", "Project", { name: "Hidden" });
        can("create", "Project");
        can("update", "Project", "name", { status: "active", tenantId: user.tenantId });
        return build();
      }
    ` });
    expect(policy.status, await policy.clone().text()).toBe(200);
    const list = await request("/entities/Project?filters.key=atlas,studio,beacon");
    expect(list.status, await list.clone().text()).toBe(200);
    const rows = await list.json();
    expect(rows).toEqual([
      expect.objectContaining({ id: "atlas", $permissions: {
        read: { allowed: true, defaultFieldAllowed: false, fields: { "id": true, "name": true, "members.tenantId": false, "members.projectId": false, "members.userId": false, "members.role": true } },
        update: { allowed: true, defaultFieldAllowed: false, fields: { name: true } },
        delete: false,
      } }),
      expect.objectContaining({ id: "beacon", $permissions: {
        read: { allowed: true, defaultFieldAllowed: false, fields: { "id": true, "name": true, "members.tenantId": false, "members.projectId": false, "members.userId": false, "members.role": false } },
        update: { allowed: true, defaultFieldAllowed: false, fields: { name: true } },
        delete: false,
      } }),
      expect.objectContaining({ id: "studio", $permissions: {
        read: { allowed: true, defaultFieldAllowed: false, fields: { "id": true, "name": false, "members.tenantId": false, "members.projectId": false, "members.userId": false, "members.role": true } },
        update: { allowed: false, defaultFieldAllowed: false, fields: { name: false } },
        delete: false,
      } }),
    ]);
    for (const row of rows) {
      expect(row).not.toHaveProperty("tenantId");
      expect(row).not.toHaveProperty("workspaceId");
      expect(row).not.toHaveProperty("status");
    }
    expect(rows[0].name).toBe("Atlas API");
    expect(rows[0].members).toEqual([{ role: "projectAdmin" }]);
    expect(rows[1]).not.toHaveProperty("members");
    expect(rows[2]).not.toHaveProperty("name");
    const get = await request(`/entities/Project/${encodeURIComponent(JSON.stringify({ id: "atlas" }))}`);
    expect(get.status, await get.clone().text()).toBe(200);
    expect(await get.json()).toEqual(rows[0]);
    const selects = trace.sql.filter(statement => statement.sql.includes("AS \"$permissions\""));
    expect(selects).toHaveLength(2);
    expect(selects.every(statement => statement.sql.includes("jsonb_build_object") && statement.sql.includes("EXISTS"))).toBe(true);

    const created = await request("/entities/Project", "PUT", {
      action: "create",
      data: { id: "created", name: "New", workspaceId: "platform", status: "active" },
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const createdRecord = await created.json();
    expect(createdRecord).toEqual({
      id: "created",
      name: "New",
      $permissions: rows[1].$permissions,
    });
    const updated = await request("/entities/Project", "PUT", {
      action: "update",
      key: { id: "atlas" },
      data: { name: "Changed" },
    });
    expect(updated.status, await updated.clone().text()).toBe(200);
    expect(await updated.json()).toEqual({ ...rows[0], name: "Changed" });

    const hiddenCreate = await request("/entities/Project", "PUT", {
      action: "create",
      data: { id: "hidden", name: "Hidden", workspaceId: "platform", status: "active" },
    });
    expect(hiddenCreate.status, await hiddenCreate.clone().text()).toBe(403);
    const hiddenUpdate = await request("/entities/Project", "PUT", {
      action: "update",
      key: { id: "atlas" },
      data: { name: "Hidden" },
    });
    expect(hiddenUpdate.status, await hiddenUpdate.clone().text()).toBe(403);
    expect(await hiddenUpdate.json()).toEqual({ error: "Reading Project denied.", kind: "denied", code: "read_entity" });
    resultValue(await sessions.use("field-permissions", async ({ db }) =>
      success(await db.query("UPDATE projects SET name = 'Hidden' WHERE id = 'beacon'"))));
    const unreadableUpdate = await request("/entities/Project", "PUT", {
      action: "update",
      key: { id: "beacon" },
      data: { name: "Visible" },
    });
    expect(unreadableUpdate.status, await unreadableUpdate.clone().text()).toBe(403);
    const { rows: savedProjects } = resultValue(await sessions.use("field-permissions", async ({ db }) =>
      success(await db.query("SELECT id, name FROM projects WHERE id IN ('atlas', 'beacon', 'hidden') ORDER BY id"))));
    expect(savedProjects).toEqual([{ id: "atlas", name: "Changed" }, { id: "beacon", name: "Hidden" }]);
  });
});

function schemaRequests(sessions: SessionService) {
  const api = createApi("/api", sessions);
  return (path: string, method = "GET", data?: unknown) => api.fetch(new Request(`http://localhost/api${path}`, {
    method,
    headers: {
      "x-playground-session": "schema-sql",
      "x-playground-scenario": "abac",
      "x-playground-identity": "alice",
      "content-type": "application/json",
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  }), { trace: { sql: [], steps: [], authorization: [] } });
}

function setup(sessions: SessionService) {
  return {
    sessions,
    async [Symbol.asyncDispose]() {
      await sessions.close();
    },
  };
}
