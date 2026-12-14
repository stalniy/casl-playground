import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it, vi } from "vitest";
import type { Identity, ScenarioId } from "../src/app/domain";
import { createDbAdapter } from "../src/api/db/createDbAdapter";
import { entityRepository } from "../src/api/repositories/entity-repository";
import { introspectPostgres } from "../src/api/db/postgres-model";
import { readonlyDefaultSql } from "../src/api/db/postgres-schema";
import { traceAuthorization } from "../src/api/services/authorization";
import { entityService, entitiesService } from "../src/api/services/entities";
import type { ExecutionTrace } from "../src/api/trace";

describe("Entity authorization", () => {
  async function setup(
    rules: (builder: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => void,
    scenario: ScenarioId = "rebac",
  ) {
    const db = await PGlite.create();
    try {
      await db.exec(readonlyDefaultSql);
      await db.exec(`
        CREATE TYPE document_state AS ENUM ('draft', 'published');
        CREATE TABLE documents (
          id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
          tenant text DEFAULT 'a', title text DEFAULT 'Untitled',
          state document_state DEFAULT 'draft'
        );
        CREATE TABLE document_grants (
          document_id text REFERENCES documents(id), user_id text,
          PRIMARY KEY (document_id, user_id)
        );
        CREATE TABLE grant_tags (
          document_id text, user_id text, tag text,
          PRIMARY KEY (document_id, user_id, tag),
          FOREIGN KEY (document_id, user_id) REFERENCES document_grants(document_id, user_id)
        );
        INSERT INTO documents (id, tenant, title) VALUES
          ('allowed', 'a', 'Allowed'), ('blocked', 'b', 'Blocked');
        INSERT INTO document_grants VALUES ('allowed', 'alice'), ('blocked', 'alice');
        INSERT INTO grant_tags VALUES ('allowed', 'alice', 'edit');
      `);
      const model = await introspectPostgres(db);
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const builder = new AbilityBuilder(createMongoAbility);
      rules(builder);
      const commit = vi.fn();
      const service = entitiesService(
        entityService(
          entityRepository(createDbAdapter(db, trace), model),
          builder.build(),
          traceAuthorization(scenario, trace, model),
        ),
        { id: "alice" } as Identity,
        commit,
      );
      return {
        db,
        service,
        trace,
        commit,
        async [Symbol.asyncDispose]() { await db.close(); },
      };
    }
    catch (error) {
      await db.close();
      throw error;
    }
  }

  it("checks current and proposed update states in SQL without a write on denial", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("update", "Document", { tenant: "a" });
      cannot("update", "Document", { state: "published" });
    });
    const { db, service, trace, commit } = fixture;
    await expect(service.update("Document", { id: "blocked" }, { tenant: "a" }))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.update("Document", { id: "allowed" }, { tenant: "b" }))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.update("Document", { id: "allowed" }, { state: "published" }))
      .rejects.toMatchObject({ status: 403 });
    expect(commit).not.toHaveBeenCalled();
    expect((await db.query("SELECT tenant, state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ tenant: "a", state: "draft" }]);
    expect((await db.query("SELECT tenant FROM documents WHERE id = 'blocked'")).rows)
      .toEqual([{ tenant: "b" }]);
    expect(await service.update("Document", { id: "allowed" }, { title: "Changed" }))
      .toMatchObject({ title: "Changed", tenant: "a", state: "draft" });
    expect(trace.sql.some(item => /^(BEGIN|ROLLBACK|COMMIT)$/.test(item.sql))).toBe(false);
    expect(trace.authorization.some(item => item.stage === "object")).toBe(false);
  });

  it("uses nested relationships and composite joins for reads, updates and UI permissions", async () => {
    await using fixture = await setup(({ can }) => {
      can(["read", "update"], "Document", {
        grants: { $elemMatch: {
          user_id: "alice",
          grant_tags: { $elemMatch: { tag: "edit" } },
        } },
      });
    });
    const { service, trace } = fixture;
    expect(await service.list("Document")).toEqual([
      expect.objectContaining({ id: "allowed", $permissions: { update: true, delete: false } }),
    ]);
    await expect(service.get("Document", { id: "blocked" }))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.update("Document", { id: "blocked" }, { title: "Denied" }))
      .rejects.toMatchObject({ status: 403 });
    expect(await service.update("Document", { id: "allowed" }, { title: "Updated" }))
      .toMatchObject({ title: "Updated" });
    expect(trace.authorization.some(item => item.stage === "object")).toBe(false);
  });

  it("evaluates proposed relationship keys and handles partial composite-key updates", async () => {
    await using fixture = await setup(({ can }) => {
      can("update", "DocumentGrant", {
        grant_tags: { $elemMatch: { tag: "edit" } },
      });
    });
    const { service, db } = fixture;
    await expect(service.update("DocumentGrant", {
      document_id: "allowed",
      user_id: "alice",
    }, { user_id: "bob" })).rejects.toMatchObject({ status: 403 });
    expect((await db.query("SELECT user_id FROM document_grants WHERE document_id = 'allowed'"))
      .rows).toEqual([{ user_id: "alice" }]);
    expect(await service.update("DocumentGrant", {
      document_id: "allowed",
      user_id: "alice",
    }, { user_id: "alice" })).toMatchObject({ document_id: "allowed", user_id: "alice" });
  });

  it("checks inserted defaults and trigger results, rolling back denied inserts", async () => {
    await using fixture = await setup(({ can }) => {
      can("create", "Document", { tenant: "a", state: "draft" });
    });
    const { db, service, commit, trace } = fixture;
    await db.exec(`
      CREATE FUNCTION rewrite_tenant() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.title = 'Rewritten' THEN NEW.tenant := 'b'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER rewrite_tenant BEFORE INSERT ON documents
        FOR EACH ROW EXECUTE FUNCTION rewrite_tenant();
    `);
    expect(await service.create("Document", {}))
      .toMatchObject({ id: expect.any(String), tenant: "a", state: "draft" });
    for (const data of [{ title: "Denied", tenant: "b" }, { title: "Rewritten" }]) {
      await expect(service.create("Document", data)).rejects.toMatchObject({ status: 403 });
    }
    expect((await db.query("SELECT count(*)::int AS count FROM documents")).rows)
      .toEqual([{ count: 3 }]);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(trace.sql.filter(item => item.sql === "ROLLBACK")).toHaveLength(2);
    expect(trace.authorization.some(item => item.stage === "object")).toBe(false);
  });

  it("checks create relationships after the actual insert", async () => {
    await using fixture = await setup(({ can }) => {
      can("create", "Document", { grants: { $elemMatch: { user_id: "alice" } } });
    });
    const { db, service } = fixture;
    await db.exec(`
      CREATE FUNCTION grant_document() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.title = 'Granted' THEN
          INSERT INTO document_grants VALUES (NEW.id, 'alice');
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER grant_document AFTER INSERT ON documents
        FOR EACH ROW EXECUTE FUNCTION grant_document();
    `);
    expect(await service.create("Document", { title: "Granted" }))
      .toMatchObject({ title: "Granted" });
    await expect(service.create("Document", { title: "Denied" }))
      .rejects.toMatchObject({ status: 403 });
    expect((await db.query("SELECT * FROM documents WHERE title = 'Denied'")).rows)
      .toHaveLength(0);
  });

  it("fails a ReBAC type check before reading or mutating records", async () => {
    await using fixture = await setup(() => {});
    const { service, trace } = fixture;
    await expect(service.update("Document", { id: "allowed" }, { title: "Denied" }))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.get("Document", { id: "allowed" }))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.create("Document", { title: "Denied" }))
      .rejects.toMatchObject({ status: 403 });
    expect(await service.list("Document")).toEqual([]);
    expect(trace.sql).toEqual([]);
  });

  it("authorizes deletes in SQL independently of read permission", async () => {
    await using fixture = await setup(({ can }) => {
      can("delete", "Document", { tenant: "a" });
    });
    const { db, service, trace } = fixture;
    await db.query("INSERT INTO documents (id) VALUES ('deletable')");
    await expect(service.delete("Document", { id: "blocked" }))
      .rejects.toMatchObject({ status: 403 });
    expect(await service.delete("Document", { id: "deletable" })).toBe(null);
    expect((await db.query("SELECT id FROM documents WHERE id = 'deletable'")).rows)
      .toHaveLength(0);
    expect((await db.query("SELECT id FROM documents WHERE id = 'blocked'")).rows)
      .toHaveLength(1);
    expect(trace.authorization.some(item => item.stage === "object")).toBe(false);
  });

  it("preserves in-memory current and proposed state checks for ABAC", async () => {
    await using fixture = await setup(({ can }) => {
      can("update", "Document", { tenant: "a" });
    }, "abac");
    await expect(fixture.service.update("Document", { id: "allowed" }, { tenant: "b" }))
      .rejects.toMatchObject({ status: 403 });
    expect(fixture.trace.authorization.filter(item => item.stage === "object"))
      .toHaveLength(2);
    expect(fixture.trace.sql.some(item => item.sql.startsWith("UPDATE"))).toBe(false);
  });
});
