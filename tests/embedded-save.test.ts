import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { createPostgresCandidate, postgresDefaultSql } from "../src/api/db/postgres-schema";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
import { introspectPostgres } from "../src/api/db/postgres-model";
import { createDbAdapter } from "../src/api/db/createDbAdapter";
import { entityRepository } from "../src/api/repositories/entity-repository";
import { entityService } from "../src/api/services/entities";
import { traceAuthorization } from "../src/api/services/authorization";
import { saveEmbedded, type RecordDraft } from "../src/api/services/embedded-save";
import type { ExecutionTrace } from "../src/api/trace";

describe(saveEmbedded, () => {
  async function setup() {
    const db = await createPostgresCandidate(`${postgresDefaultSql}
    COMMENT ON TABLE users IS '@embed(project_memberships as memberships)';`, defaultSeeds);
    try {
      const model = await introspectPostgres(db);
      function context(
        rules?: (builder: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => void,
      ) {
        const builder = new AbilityBuilder(createMongoAbility);
        if (rules) rules(builder);
        else builder.can("manage", "all");
        const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
        return { ctx: entityService(entityRepository(createDbAdapter(db, trace), model), builder.build(), traceAuthorization("rebac", trace, model)), trace };
      }
      function section(parent: string, operations: RecordDraft[]) {
        const entity = model.entities.find(item => item.table === parent)!;
        const embedding = entity.embeddings![0];
        return { field: embedding.field, foreignKey: embedding.foreignKeys[0], operations };
      }
      return {
        db,
        context,
        section,
        async [Symbol.asyncDispose]() { await db.close(); },
      };
    }
    catch (error) {
      await db.close();
      throw error;
    }
  }
  function project(name: string): RecordDraft {
    return { action: "create", data: { name, tenantId: "tenant-1", workspaceId: "platform", status: "active" } };
  }

  it("binds generated parent keys and effective child defaults before authorizing", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { ctx } = context(({ can }) => {
      can("create", "Project");
      can("create", "ProjectMembership", { role: "projectAdmin", projectId: { $ne: null } });
    });
    const row = await saveEmbedded(ctx, "Project", {
      ...project("Generated"),
      children: [section("projects", [
        { action: "create", data: { tenantId: "tenant-1", userId: "alice" } },
        { action: "create", data: { tenantId: "tenant-1", userId: "maya" } },
      ])],
    }, "alice");
    expect(row.id).toMatch(/^[a-f0-9-]{36}$/);
    expect((await db.query("SELECT * FROM project_memberships WHERE \"projectId\" = $1", [row.id])).rows)
      .toEqual(expect.arrayContaining([
        { projectId: row.id, userId: "alice", tenantId: "tenant-1", role: "projectAdmin" },
        { projectId: row.id, userId: "maya", tenantId: "tenant-1", role: "projectAdmin" },
      ]));
  });

  it("allows child-only changes from either parent without synthetic parent updates", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { ctx, trace } = context(({ can }) => {
      can("read", "all");
      can("manage", "ProjectMembership");
    });
    await saveEmbedded(ctx, "Project", {
      action: "update",
      key: { id: "atlas" },
      children: [section("projects", [{ action: "update", key: { projectId: "atlas", userId: "alice" }, data: { role: "viewer" } }])],
    }, "alice");
    await saveEmbedded(ctx, "User", {
      action: "update",
      key: { id: "alice" },
      children: [section("users", [{ action: "update", key: { projectId: "atlas", userId: "alice" }, data: { role: "projectAdmin" } }])],
    }, "alice");
    expect(trace.sql.some(item => /^UPDATE "(?:projects|users)"/.test(item.sql))).toBe(false);
  });

  it("rolls back the parent and all children on a late database failure", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { ctx } = context();
    await expect(saveEmbedded(ctx, "Project", {
      ...project("Rollback"),
      children: [section("projects", [
        { action: "create", data: { tenantId: "tenant-1", userId: "alice" } },
        { action: "create", data: { tenantId: "tenant-1", userId: "alice" } },
      ])],
    }, "alice")).rejects.toThrow(/duplicate key/i);
    expect((await db.query("SELECT * FROM projects WHERE name = 'Rollback'")).rows).toHaveLength(0);
  });

  it("rolls back the parent and earlier children when an inserted child fails authorization", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { ctx, trace } = context(({ can }) => {
      can("create", "Project");
      can("create", "ProjectMembership", { role: "projectAdmin" });
    });
    await expect(saveEmbedded(ctx, "Project", {
      ...project("Authorization rollback"),
      children: [section("projects", [
        { action: "create", data: { tenantId: "tenant-1", userId: "alice" } },
        { action: "create", data: { tenantId: "tenant-1", userId: "maya", role: "viewer" } },
      ])],
    }, "alice")).rejects.toMatchObject({ status: 403 });
    expect((await db.query("SELECT * FROM projects WHERE name = 'Authorization rollback'"))
      .rows).toHaveLength(0);
    expect(trace.sql.filter(item => item.sql.startsWith("INSERT"))).toHaveLength(3);
    expect(trace.sql.at(-1)?.sql).toBe("ROLLBACK");
    expect(trace.authorization.some(item => item.stage === "object")).toBe(false);
  });

  it("rejects key changes, moved children and undeclared sections", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { ctx } = context();
    for (const operation of [
      { action: "update", key: { projectId: "atlas", userId: "alice" }, data: { userId: "bob" } },
      { action: "delete", key: { projectId: "beacon", userId: "alice" } },
      { action: "delete", key: { projectId: "missing", userId: "alice" } },
    ] as RecordDraft[]) {
      await expect(saveEmbedded(ctx, "Project", {
        action: "update",
        key: { id: "atlas" },
        children: [section("projects", [operation])],
      }, "alice")).rejects.toThrow(/keys cannot be changed|unavailable/);
    }
    await expect(saveEmbedded(ctx, "Workspace", {
      action: "update",
      key: { id: "platform" },
      children: [{ field: "members", foreignKey: 0, operations: [] }],
    }, "alice")).rejects.toThrow("Invalid embedded section");
  });

  it("checks both current and proposed states and child visibility", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { ctx } = context(({ can }) => {
      can("read", "Project");
      can("read", "ProjectMembership", { userId: "alice" });
      can("update", "ProjectMembership", { role: "projectAdmin" });
    });
    await expect(saveEmbedded(ctx, "Project", {
      action: "update",
      key: { id: "atlas" },
      children: [section("projects", [{ action: "update", key: { projectId: "atlas", userId: "alice" }, data: { role: "viewer" } }])],
    }, "alice")).rejects.toThrow("Update denied");
    await expect(saveEmbedded(ctx, "Project", {
      action: "update",
      key: { id: "beacon" },
      children: [section("projects", [{ action: "delete", key: { projectId: "beacon", userId: "maya" } }])],
    }, "alice")).rejects.toThrow("Record unavailable");
  });

  it("does not let staged membership additions grant permission", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { ctx } = context(({ can }) => {
      can("read", "all");
      can("create", "ProjectMembership");
      can("update", "User", { project_memberships: { $elemMatch: { userId: "eli" } } });
    });
    await expect(saveEmbedded(ctx, "User", {
      action: "update",
      key: { id: "eli" },
      data: { name: "Granted" },
      children: [section("users", [{ action: "create", data: { tenantId: "tenant-1", projectId: "atlas" } }])],
    }, "eli")).rejects.toThrow("Update denied");
  });

  it("keeps starting-state grants through removal and uses the new state on later saves", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { ctx, trace } = context(({ can }) => {
      can("read", "all");
      can("delete", "ProjectMembership");
      can("update", "User", { project_memberships: { $elemMatch: { projectId: "atlas" } } });
    });
    await saveEmbedded(ctx, "User", {
      action: "update",
      key: { id: "alice" },
      data: { name: "Alice changed" },
      children: [section("users", [{ action: "delete", key: { projectId: "atlas", userId: "alice" } }])],
    }, "alice");
    const firstWrite = trace.steps.findIndex(step => step.kind === "sql"
      && /^(UPDATE|DELETE|INSERT)/.test(step.statement.sql));
    const lastCheck = trace.steps.length - 1
      - [...trace.steps].reverse().findIndex(step => step.kind === "check");
    expect(lastCheck).toBeLessThan(firstWrite);
    await expect(saveEmbedded(ctx, "User", {
      action: "update",
      key: { id: "alice" },
      data: { name: "Denied" },
    }, "alice")).rejects.toThrow("Update denied");
  });

  it("denies child creates and deletes independently and preserves untouched hidden rows", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { ctx } = context(({ can }) => {
      can("read", "Project");
      can("read", "ProjectMembership", { userId: "eli" });
    });
    await saveEmbedded(ctx, "Project", { action: "update", key: { id: "beacon" } }, "eli");
    expect((await db.query("SELECT * FROM project_memberships WHERE \"projectId\" = 'beacon'")).rows)
      .toContainEqual({ projectId: "beacon", userId: "maya", tenantId: "tenant-1", role: "projectAdmin" });
    const denied = context(({ can }) => {
      can("read", "all");
    });
    for (const operation of [
      { action: "create", data: { tenantId: "tenant-1", userId: "eli" } },
      { action: "delete", key: { projectId: "beacon", userId: "maya" } },
    ] as RecordDraft[]) {
      await expect(saveEmbedded(denied.ctx, "Project", {
        action: "update",
        key: { id: "beacon" },
        children: [section("projects", [operation])],
      }, "eli")).rejects.toThrow(/Create denied|Delete denied/);
    }
  });

  it("saves new descendants recursively using each generated enclosing key", async () => {
    const recursive = await createPostgresCandidate(`${postgresDefaultSql}
    COMMENT ON TABLE workspaces IS '@embed(projects as projects)';`, defaultSeeds);
    try {
      const recursiveModel = await introspectPostgres(recursive);
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const ctx = entityService(entityRepository(createDbAdapter(recursive, trace), recursiveModel), createMongoAbility([{ action: "manage", subject: "all" }]), traceAuthorization("rebac", trace, recursiveModel));
      const workspace = recursiveModel.entities.find(entity => entity.table === "workspaces")!;
      const project = recursiveModel.entities.find(entity => entity.table === "projects")!;
      const row = await saveEmbedded(ctx, "Workspace", {
        action: "create",
        data: { name: "Recursive workspace", tenantId: "tenant-1" },
        children: [{ field: "projects", foreignKey: workspace.embeddings![0].foreignKeys[0], operations: [{
          action: "create",
          data: { name: "Nested", tenantId: "tenant-1", status: "active" },
          children: [{ field: "members", foreignKey: project.embeddings![0].foreignKeys[0], operations: [
            { action: "create", data: { tenantId: "tenant-1", userId: "eli", role: "viewer" } },
          ] }],
        }] }],
      }, "eli");
      const projects = (await recursive.query<{ id: string }>("SELECT id FROM projects WHERE \"workspaceId\" = $1", [row.id])).rows;
      expect(projects).toHaveLength(1);
      expect((await recursive.query("SELECT * FROM project_memberships WHERE \"projectId\" = $1", [projects[0].id])).rows)
        .toEqual([{ projectId: projects[0].id, userId: "eli", tenantId: "tenant-1", role: "viewer" }]);
    }
    finally {
      await recursive.close();
    }
  });

  it("uses starting-state relationships for sibling operations in both draft orders", async () => {
    const database = await createPostgresCandidate(`${postgresDefaultSql}
    ALTER TABLE users ADD workspace text REFERENCES workspaces(id);
    COMMENT ON TABLE workspaces IS '@embed(projects as projects, users as people)';`, defaultSeeds);
    try {
      await database.query("UPDATE users SET workspace = 'platform' WHERE id IN ('alice', 'eli')");
      const dataModel = await introspectPostgres(database);
      const workspace = dataModel.entities.find(entity => entity.table === "workspaces")!;
      const project = dataModel.entities.find(entity => entity.table === "projects")!;
      const builder = new AbilityBuilder(createMongoAbility);
      builder.can("read", "all");
      builder.can("create", "ProjectMembership");
      builder.can("delete", "ProjectMembership");
      builder.can("update", "User", { project_memberships: { $elemMatch: { projectId: "atlas" } } });
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const ctx = entityService(entityRepository(createDbAdapter(database, trace), dataModel), builder.build(), traceAuthorization("rebac", trace, dataModel));
      const membership = (op: RecordDraft) => ({
        field: "members",
        foreignKey: project.embeddings![0].foreignKeys[0],
        operations: [op],
      });
      const projectSection = (op: RecordDraft) => ({
        field: "projects",
        foreignKey: workspace.embeddings!.find(item => item.field === "projects")!.foreignKeys[0],
        operations: [{ action: "update" as const, key: { id: "atlas" }, children: [membership(op)] }],
      });
      const userSection = (id: string) => ({
        field: "people",
        foreignKey: workspace.embeddings!.find(item => item.field === "people")!.foreignKeys[0],
        operations: [{ action: "update" as const, key: { id }, data: { name: "Permitted" } }],
      });
      for (const reverse of [false, true]) {
        const removal = projectSection({ action: "delete", key: { projectId: "atlas", userId: "alice" } });
        const edit = userSection("alice");
        await saveEmbedded(ctx, "Workspace", {
          action: "update",
          key: { id: "platform" },
          children: reverse ? [edit, removal] : [removal, edit],
        }, "alice");
        await expect(saveEmbedded(ctx, "User", {
          action: "update",
          key: { id: "alice" },
          data: { name: "Denied later" },
        }, "alice")).rejects.toThrow("Update denied");
        await database.query("INSERT INTO project_memberships (\"projectId\", \"userId\", \"tenantId\") VALUES ('atlas', 'alice', 'tenant-1')");
        await database.query("UPDATE users SET name = 'Alice' WHERE id = 'alice'");
        const grant = projectSection({ action: "create", data: { tenantId: "tenant-1", userId: "eli" } });
        const protectedEdit = userSection("eli");
        await expect(saveEmbedded(ctx, "Workspace", {
          action: "update",
          key: { id: "platform" },
          children: reverse ? [protectedEdit, grant] : [grant, protectedEdit],
        }, "eli")).rejects.toThrow("Update denied");
        expect((await database.query("SELECT * FROM project_memberships WHERE \"userId\" = 'eli'")).rows).toHaveLength(0);
      }
    }
    finally {
      await database.close();
    }
  });
});
