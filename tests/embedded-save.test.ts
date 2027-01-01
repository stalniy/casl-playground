import { resultValue } from "./result-value.ts";
import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { createEntitySchemaService } from "./entity-schema-service.ts";
import { createPostgresDb } from "./postgres-db.ts";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema.ts";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds.ts";
import { EntityService } from "../src/api/app/services/EntityService.ts";
import { EntityAuthorizationService } from "../src/api/app/services/EntityAuthorizationService.ts";
import type { CreateEntityInstruction, EmbeddedEntitySaveInstruction, Identity, SaveEntityInstruction } from "../src/app/domain.ts";
import type { ExecutionTrace } from "../src/api/app/trace.ts";
import { fieldName, RecordForm } from "../src/ui/pm-app/record-form.ts";
import type { EntitySchemaSeeds } from "../src/api/infra/repositories/EntitySchemaRepository.ts";

describe("Embedded save", () => {
  it("reads and evaluates each note relationship through its own alias", async () => {
    await using fixture = await setup(projectNotesSql, projectNotesSeeds);
    const { service, actor } = fixture.context();
    const note = { code: "linked", sourceProjectId: "atlas", targetProjectId: "beacon", body: "Original" };
    expect(resultValue(await service.get("Project", { id: "atlas" }, actor)).props)
      .toMatchObject({ sourceNotes: [note], targetNotes: [] });
    expect(resultValue(await service.get("Project", { id: "beacon" }, actor)).props)
      .toMatchObject({ sourceNotes: [], targetNotes: [note] });

    const source = fixture.context(({ can }) =>
      can("read", "Project", { sourceNotes: { $elemMatch: { code: "linked" } } }));
    const target = fixture.context(({ can }) =>
      can("read", "Project", { targetNotes: { $elemMatch: { code: "linked" } } }));
    expect(resultValue(await source.service.list("Project", source.actor)).map(({ props }) => props.id))
      .toEqual(["atlas"]);
    expect(resultValue(await target.service.list("Project", target.actor)).map(({ props }) => props.id))
      .toEqual(["beacon"]);
  });

  it("stages additions and edits with the selected alias and binds only its link on create", async () => {
    await using fixture = await setup(projectNotesSql, projectNotesSeeds);
    const { service, actor } = fixture.context();
    const atlas = resultValue(await service.get("Project", { id: "atlas" }, actor));
    const form = new RecordForm(
      fixture.entitySchema.listEntityTypeMetadata(),
      atlas.type.metadata,
      atlas.props,
    );
    const [source, target] = form.root.sections;
    expect(source.field).toBe("sourceNotes");
    expect(target.field).toBe("targetNotes");
    expect(source.nodes.map(node => node.row?.code)).toEqual(["linked"]);
    expect(target.nodes).toEqual([]);
    const sourceNote = source.nodes[0];
    const targetNote = form.add(form.root, target);
    const data = new FormData();
    data.set(fieldName(sourceNote, "body"), "Edited");
    data.set(fieldName(targetNote, "code"), "added");
    data.set(fieldName(targetNote, `fk:${source.fk.id}`), "[\"beacon\"]");
    data.set(fieldName(targetNote, `fk:${target.fk.id}`), "[\"beacon\"]");
    const draft = form.draft(data);
    expect(draft.children).toEqual([
      { field: "sourceNotes", foreignKey: source.fk.id, operations: [{
        action: "update",
        key: { code: "linked" },
        data: { body: "Edited" },
        children: [],
      }] },
      { field: "targetNotes", foreignKey: target.fk.id, operations: [{
        action: "create",
        data: { code: "added", sourceProjectId: "beacon" },
        children: [],
      }] },
    ]);

    expect(resultValue(await service.save("Project", draft, actor)).props).toMatchObject({
      sourceNotes: [{ code: "linked", body: "Edited", sourceProjectId: "atlas", targetProjectId: "beacon" }],
      targetNotes: [{ code: "added", sourceProjectId: "beacon", targetProjectId: "atlas" }],
    });
  });

  it("rejects mismatched alias identifiers and removes records only through the selected relationship", async () => {
    await using fixture = await setup(projectNotesSql, projectNotesSeeds);
    const { service, actor } = fixture.context();
    const projects = fixture.entitySchema.getEntityTypeOrThrow("Project");
    const [source, target] = projects.metadata.embeddings!;
    const removeLinked = (id: string, field: string, foreignKey: number) => service.save("Project", {
      action: "update",
      key: { id },
      children: [{ field, foreignKey, operations: [{ action: "delete", key: { code: "linked" } }] }],
    }, actor);
    await expect(removeLinked("atlas", target.field, source.foreignKeys[0]))
      .resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Invalid embedding") } });
    await expect(removeLinked("atlas", target.field, target.foreignKeys[0]))
      .resolves.toMatchObject({ ok: false, error: { code: "embedded_record_unavailable", details: { reason: "delete_not_applied" } } });
    expect(resultValue(await removeLinked("beacon", target.field, target.foreignKeys[0])).props)
      .toMatchObject({ targetNotes: [] });
    expect(resultValue(await service.get("Project", { id: "atlas" }, actor)).props)
      .toMatchObject({ sourceNotes: [] });
  });

  function project(name: string): CreateEntityInstruction {
    return { action: "create", data: { name, tenantId: "tenant-1", workspaceId: "platform", status: "active" } };
  }

  it("binds actor and parent fields without accepting conflicting values", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { service, actor } = context(({ can }) => {
      can("read", "Project");
      can("create", "Project", { tenantId: "tenant-1" });
      can("update", "Project");
    });
    const created = resultValue(await service.save("Project", {
      action: "create",
      data: { name: "Bound", workspaceId: "platform", status: "active" },
      children: [section("projects", [
        { action: "create", data: { userId: "maya" } },
      ])],
    }, actor)).props;
    expect(created).toMatchObject({
      tenantId: "tenant-1",
      members: [{ projectId: created.id, userId: "maya", tenantId: "tenant-1" }],
    });
    await expect(service.save("Project", {
      action: "create",
      data: { name: "Spoofed", tenantId: "tenant-2", workspaceId: "platform", status: "active" },
    }, actor)).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"tenantId\"") } });
    await expect(service.save("Project", {
      action: "update",
      key: { id: "atlas" },
      data: { tenantId: "tenant-2" },
    }, actor)).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"tenantId\"") } });
    await expect(service.save("Project", {
      action: "update",
      key: { id: "orbit-launch" },
      data: { name: "Changed" },
      children: [section("projects", [{ action: "create", data: { userId: "alice" } }])],
    }, actor)).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"tenantId\"") } });
    expect((await db.query("SELECT name FROM projects WHERE id = 'orbit-launch'")).rows)
      .toEqual([{ name: "Orbit Launch" }]);
    expect((await db.query("SELECT name FROM projects WHERE name = 'Spoofed'")).rows).toEqual([]);
  });

  it("uses each call's actor for permissions, bindings, and self-deletion", async () => {
    await using fixture = await setup();
    const { service, trace } = fixture.context();
    const authzFor = (identity: Identity) => new EntityAuthorizationService(
      identity,
      "rebac",
      trace,
      () => createMongoAbility([
        { action: ["create", "read"], subject: "Project", conditions: { tenantId: identity.tenantId } },
        { action: "delete", subject: "User" },
      ]),
    );
    const alice = authzFor(defaultSeeds.users[0]);
    const noah = authzFor(defaultSeeds.users[1]);
    const draft = (id: string, workspaceId: string, userId: string): CreateEntityInstruction => ({
      action: "create",
      data: { id, name: id, workspaceId, status: "active" },
      children: [fixture.section("projects", [{ action: "create", data: { userId } }])],
    });
    resultValue(await service.save("Project", draft("alice-project", "platform", "alice"), alice));
    const { props: row } = resultValue(await service.save("Project", draft("noah-project", "orbit", "noah"), noah));
    expect(row).toMatchObject({
      tenantId: "tenant-2",
      members: [{ projectId: "noah-project", userId: "noah", tenantId: "tenant-2" }],
    });
    await expect(service.get("Project", { id: "alice-project" }, noah))
      .resolves.toMatchObject({ ok: false, error: { code: "read_entity" } });
    await expect(service.get("Project", { id: "alice-project" }, alice))
      .resolves.toMatchObject({ ok: true, value: { props: { tenantId: "tenant-1" } } });
    await expect(service.delete("User", { id: "noah" }, noah))
      .resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "delete_entity" } });
  });

  it("binds generated parent keys and applies child defaults with parent create permission", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { service, actor } = context(({ can }) => {
      can("read", "Project");
      can("create", "Project");
    });
    const row = resultValue(await service.save("Project", {
      ...project("Generated"),
      children: [section("projects", [
        { action: "create", data: { tenantId: "tenant-1", userId: "alice" } },
        { action: "create", data: { tenantId: "tenant-1", userId: "maya" } },
      ])],
    }, actor)).props;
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
    const { service, actor, trace } = context(({ can }) => {
      can("read", "all");
      can("update", ["Project", "User"]);
    });
    const project = resultValue(await service.save("Project", {
      action: "update",
      key: { id: "atlas" },
      children: [section("projects", [{ action: "update", key: { projectId: "atlas", userId: "alice" }, data: { role: "viewer" } }])],
    }, actor)).props;
    expect(project.members).toContainEqual(expect.objectContaining({ userId: "alice", role: "viewer" }));
    const user = resultValue(await service.save("User", {
      action: "update",
      key: { id: "alice" },
      children: [section("users", [{ action: "update", key: { projectId: "atlas", userId: "alice" }, data: { role: "projectAdmin" } }])],
    }, actor)).props;
    expect(user.memberships).toContainEqual(
      expect.objectContaining({ projectId: "atlas", role: "projectAdmin" }),
    );
    expect(trace.sql.some(item => /^UPDATE "(?:projects|users)"/.test(item.sql))).toBe(false);
    expect(trace.authorization.every(item => item.subject !== "ProjectMembership")).toBe(true);
  });

  it("loads embedded rows through readable aggregate roots and rejects standalone operations", async () => {
    await using fixture = await setup();
    const { service, actor, trace } = fixture.context(({ can, cannot }) => {
      can(["read", "update"], "Project", { id: "atlas" });
      can("read", "User", { id: "maya" });
      cannot("read", "ProjectMembership");
      can(["update", "delete"], "ProjectMembership");
    });
    const key = { projectId: "atlas", userId: "alice" };
    expect(resultValue(await service.list("Project", actor)).map(({ props }) => props)).toEqual([expect.objectContaining({
      id: "atlas",
      members: expect.arrayContaining([expect.objectContaining(key)]),
      $permissions: expect.objectContaining({
        update: expect.objectContaining({ allowed: true }),
        delete: false,
      }),
    })]);
    expect(resultValue(await service.get("User", { id: "maya" }, actor)).props).toMatchObject({
      memberships: expect.arrayContaining([expect.objectContaining({ userId: "maya" })]),
    });
    await expect(service.list("ProjectMembership", actor)).resolves.toMatchObject({ ok: false, error: { code: "direct_embedded_type_access" } });
    await expect(service.get("ProjectMembership", key, actor)).resolves.toMatchObject({ ok: false, error: { code: "direct_embedded_type_access" } });
    await expect(service.save("ProjectMembership", { action: "update", key, data: { role: "viewer" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "direct_embedded_type_access" } });
    await expect(service.delete("project_memberships", key, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "direct_embedded_type_access" } });
    expect(trace.authorization.every(item => item.subject !== "ProjectMembership")).toBe(true);
  });

  it("rejects orphan records when a parent reference has a null value", async () => {
    await using fixture = await setup(`
      ALTER TABLE projects ADD external_code text UNIQUE;
      CREATE TABLE notes (code text PRIMARY KEY, project_code text REFERENCES projects(external_code));
      COMMENT ON TABLE projects IS '@embed(notes via notes_project_code_fkey as notes)';
      INSERT INTO notes VALUES ('orphan', NULL);
    `);
    const { service, actor } = fixture.context(({ can }) => can("manage", "Project"));
    await expect(service.list("Note", actor)).resolves.toMatchObject({ ok: false, error: { code: "direct_embedded_type_access" } });
    expect(resultValue(await service.get("Project", { id: "atlas" }, actor)).props).toMatchObject({ notes: [] });
    await expect(service.save("Project", {
      action: "update",
      key: { id: "atlas" },
      children: [fixture.section("projects", [{ action: "delete", key: { code: "orphan" } }])],
    }, actor)).resolves.toMatchObject({ ok: false, error: { code: "embedded_record_unavailable", details: { reason: "missing_parent_link" } } });
    expect((await fixture.db.query("SELECT * FROM notes")).rows).toEqual([{ code: "orphan", project_code: null }]);
  });

  it("validates embedded fields before executing any parent or child writes", async () => {
    await using fixture = await setup();
    const { service, actor, trace } = fixture.context(({ can }) => can("manage", "Project"));
    for (const data of [{ role: "invalid" }, { role: 123 }, { unknown: "value" }] as SaveEntityInstruction["data"][]) {
      await expect(service.save("Project", {
        action: "update",
        key: { id: "atlas" },
        data: { name: "Changed" },
        children: [fixture.section("projects", [{ action: "update", key: { projectId: "atlas", userId: "alice" }, data }])],
      }, actor)).resolves.toMatchObject({ ok: false, error: { code: "entity_data_invalid", message: expect.stringContaining("ProjectMembership") } });
    }
    expect(trace.sql.some(item => /^(INSERT|UPDATE|DELETE)/.test(item.sql))).toBe(false);
  });

  it("rolls back the parent and all children on a late database failure", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { service, actor } = context();
    await expect(service.save("Project", {
      ...project("Rollback"),
      children: [section("projects", [
        { action: "create", data: { tenantId: "tenant-1", userId: "alice" } },
        { action: "create", data: { tenantId: "tenant-1", userId: "alice" } },
      ])],
    }, actor)).resolves.toMatchObject({
      ok: false,
      error: { code: "entity_save_rejected", details: { sqlState: "23505" }, message: expect.stringMatching(/duplicate key/i) },
    });
    expect((await db.query("SELECT * FROM projects WHERE name = 'Rollback'")).rows).toHaveLength(0);
  });

  it("rolls back the root and child when a child trigger changes a root binding", async () => {
    await using fixture = await setup(projectNotesSql, projectNotesSeeds);
    const { db, context, section } = fixture;
    const { service, actor, trace } = context();
    await db.exec(`
      CREATE FUNCTION rewrite_project_tenant() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE projects SET "tenantId" = 'tenant-2' WHERE id = NEW."sourceProjectId";
        RETURN NEW;
      END $$;
      CREATE TRIGGER rewrite_project_tenant AFTER INSERT ON notes
        FOR EACH ROW EXECUTE FUNCTION rewrite_project_tenant();
    `);
    const draft = project("Rollback");
    await expect(service.save("Project", {
      ...draft,
      data: { ...draft.data, id: "rollback" },
      children: [section("projects", [
        { action: "create", data: { code: "rollback", targetProjectId: "beacon" } },
      ])],
    }, actor)).resolves.toMatchObject({
      ok: false,
      error: { code: "bound_field_changed", details: { column: "tenantId" }, message: expect.stringContaining("Bound field \"tenantId\"") },
    });
    expect(trace.sql.at(-1)?.sql).toBe("ROLLBACK");
    expect((await db.query("SELECT id FROM projects WHERE id = 'rollback'")).rows).toEqual([]);
    expect((await db.query("SELECT code FROM notes WHERE code = 'rollback'")).rows).toEqual([]);
  });

  it("allows child writes even when a child rule denies the resulting record", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { service, actor, trace } = context(({ can, cannot }) => {
      can("read", "Project");
      can("create", "Project");
      cannot("create", "ProjectMembership", { role: "viewer" });
    });
    await db.exec(`
      CREATE FUNCTION rewrite_membership_role() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."userId" = 'maya' THEN NEW.role := 'viewer'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER rewrite_membership_role BEFORE INSERT ON project_memberships
        FOR EACH ROW EXECUTE FUNCTION rewrite_membership_role();
    `);
    const saved = resultValue(await service.save("Project", {
      ...project("Inherited authorization"),
      children: [section("projects", [
        { action: "create", data: { tenantId: "tenant-1", userId: "alice" } },
        { action: "create", data: { tenantId: "tenant-1", userId: "maya" } },
      ])],
    }, actor)).props;
    expect((await db.query("SELECT role FROM project_memberships WHERE \"projectId\" = $1 ORDER BY role", [saved.id])).rows)
      .toEqual([{ role: "viewer" }, { role: "projectAdmin" }]);
    expect(trace.sql.filter(item => item.sql.startsWith("INSERT"))).toHaveLength(3);
    expect(trace.sql.at(-1)?.sql).toBe("COMMIT");
    expect(trace.authorization.every(item => item.subject !== "ProjectMembership")).toBe(true);
  });

  it("rejects key changes, moved children and undeclared sections", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { service, actor } = context();
    const cases: { operation: EmbeddedEntitySaveInstruction; code: string; message: RegExp }[] = [
      {
        operation: { action: "update", key: { projectId: "atlas", userId: "alice" }, data: { userId: "bob" } },
        code: "immutable_key_changed",
        message: /keys cannot be changed/,
      },
      {
        operation: { action: "delete", key: { projectId: "beacon", userId: "alice" } },
        code: "embedded_record_unavailable",
        message: /unavailable/,
      },
      {
        operation: { action: "delete", key: { projectId: "missing", userId: "alice" } },
        code: "embedded_record_unavailable",
        message: /unavailable/,
      },
    ];
    for (const { operation, code, message } of cases) {
      await expect(service.save("Project", {
        action: "update",
        key: { id: "atlas" },
        children: [section("projects", [operation])],
      }, actor)).resolves.toMatchObject({
        ok: false,
        error: { code, message: expect.stringMatching(message) },
      });
    }
    await expect(service.save("Workspace", {
      action: "update",
      key: { id: "platform" },
      children: [{ field: "members", foreignKey: 0, operations: [] }],
    }, actor)).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Invalid embedding") } });
  });

  it("denies child-only operations without parent update permission", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { service, actor } = context(({ can }) => {
      can("read", "Project");
      can("read", "ProjectMembership", { userId: "alice" });
      can("update", "ProjectMembership", { role: "projectAdmin" });
    });
    await expect(service.save("Project", {
      action: "update",
      key: { id: "atlas" },
      children: [section("projects", [{ action: "update", key: { projectId: "atlas", userId: "alice" }, data: { role: "viewer" } }])],
    }, actor)).resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "save_entity", details: { action: "update" } } });
    await expect(service.save("Project", {
      action: "update",
      key: { id: "beacon" },
      children: [section("projects", [{ action: "delete", key: { projectId: "beacon", userId: "maya" } }])],
    }, actor)).resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "save_entity", details: { action: "update" } } });
  });

  it("does not let staged membership additions grant permission", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { service, actor } = context(({ can }) => {
      can("read", "all");
      can("update", "User", { project_memberships: { $elemMatch: { userId: "eli" } } });
    });
    await expect(service.save("User", {
      action: "update",
      key: { id: "eli" },
      data: { name: "Granted" },
      children: [section("users", [{ action: "create", data: { tenantId: "tenant-1", projectId: "atlas" } }])],
    }, actor)).resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "save_entity", details: { action: "update" } } });
  });

  it("keeps starting-state grants through removal and uses the new state on later saves", async () => {
    await using fixture = await setup();
    const { context, section } = fixture;
    const { service, actor, trace } = context(({ can }) => {
      can("read", "all");
      can("update", "User", { project_memberships: { $elemMatch: { projectId: "atlas" } } });
    });
    resultValue(await service.save("User", {
      action: "update",
      key: { id: "alice" },
      data: { name: "Alice changed" },
      children: [section("users", [{ action: "delete", key: { projectId: "atlas", userId: "alice" } }])],
    }, actor));
    const firstWrite = trace.steps.findIndex(step => step.kind === "sql"
      && /\b(?:UPDATE|DELETE|INSERT)\b/.test(step.statement.sql));
    const updateCheck = trace.steps.findIndex(step => step.kind === "predicate"
      && step.filter.action === "update" && step.filter.subject === "User");
    expect(updateCheck).toBeGreaterThanOrEqual(0);
    expect(updateCheck).toBeLessThan(firstWrite);
    expect(trace.authorization.every(item => item.subject === "User")).toBe(true);
    await expect(service.save("User", {
      action: "update",
      key: { id: "alice" },
      data: { name: "Denied" },
    }, actor)).resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "save_entity", details: { action: "update" } } });
  });

  it("denies child creates and deletes on read-only parents and preserves untouched rows", async () => {
    await using fixture = await setup();
    const { db, context, section } = fixture;
    const { service, actor } = context(({ can }) => {
      can("read", "Project");
    });
    await expect(service.save("Project", { action: "update", key: { id: "beacon" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "save_entity", details: { action: "update" } } });
    expect((await db.query("SELECT * FROM project_memberships WHERE \"projectId\" = 'beacon'")).rows)
      .toContainEqual({ projectId: "beacon", userId: "maya", tenantId: "tenant-1", role: "projectAdmin" });
    const denied = context(({ can }) => {
      can("read", "all");
    });
    for (const operation of [
      { action: "create", data: { tenantId: "tenant-1", userId: "eli" } },
      { action: "delete", key: { projectId: "beacon", userId: "maya" } },
    ] as EmbeddedEntitySaveInstruction[]) {
      await expect(denied.service.save("Project", {
        action: "update",
        key: { id: "beacon" },
        children: [section("projects", [operation])],
      }, denied.actor)).resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "save_entity", details: { action: "update" } } });
    }
  });

  it("saves new descendants recursively using each generated enclosing key", async () => {
    const recursive = resultValue(await createPostgresDb(`${DEFAULT_SCHEMA_SQL}
    COMMENT ON TABLE workspaces IS '@embed(projects via "projects_workspaceId_fkey" as projects)';`, defaultSeeds));
    try {
      const entitySchemaService = createEntitySchemaService(recursive);
      const recursiveEntitySchema = await entitySchemaService.load();
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const service = new EntityService(recursive.withTrace(trace), entitySchemaService);
      const actor = new EntityAuthorizationService(
        defaultSeeds.users[0],
        "rebac",
        trace,
        () => createMongoAbility([
          { action: "create", subject: "Workspace" },
          { action: "read", subject: "Workspace" },
        ]),
      );
      const workspace = recursiveEntitySchema.listEntityTypeMetadata().find(entity => entity.table === "workspaces")!;
      const project = recursiveEntitySchema.listEntityTypeMetadata().find(entity => entity.table === "projects")!;
      const row = resultValue(await service.save("Workspace", {
        action: "create",
        data: { name: "Recursive workspace", tenantId: "tenant-1" },
        children: [{ field: "projects", foreignKey: workspace.embeddings![0].foreignKeys[0], operations: [{
          action: "create",
          data: { name: "Nested", tenantId: "tenant-1", status: "active" },
          children: [{ field: "members", foreignKey: project.embeddings![0].foreignKeys[0], operations: [
            { action: "create", data: { tenantId: "tenant-1", userId: "eli", role: "viewer" } },
          ] }],
        }] }],
      }, actor)).props;
      expect(row.projects).toMatchObject([{
        name: "Nested",
        workspaceId: row.id,
        members: [{ userId: "eli", role: "viewer" }],
      }]);
      const projects = (await recursive.query<{ id: string }>("SELECT id FROM projects WHERE \"workspaceId\" = $1", [row.id])).rows;
      expect(projects).toHaveLength(1);
      expect((await recursive.query("SELECT * FROM project_memberships WHERE \"projectId\" = $1", [projects[0].id])).rows)
        .toEqual([{ projectId: projects[0].id, userId: "eli", tenantId: "tenant-1", role: "viewer" }]);
    }
    finally {
      await recursive.close();
    }
  });

  it("uses starting-state parent relationships for sibling operations in both draft orders", async () => {
    const database = resultValue(await createPostgresDb(`${DEFAULT_SCHEMA_SQL}
    ALTER TABLE users ADD workspace text REFERENCES workspaces(id);
    COMMENT ON TABLE workspaces IS '@embed(projects via "projects_workspaceId_fkey" as projects, users via users_workspace_fkey as people)';`, defaultSeeds));
    try {
      await database.query("UPDATE users SET workspace = 'platform' WHERE id IN ('alice', 'eli')");
      const entitySchemaService = createEntitySchemaService(database);
      const entitySchema = await entitySchemaService.load();
      const workspace = entitySchema.listEntityTypeMetadata().find(entity => entity.table === "workspaces")!;
      const project = entitySchema.listEntityTypeMetadata().find(entity => entity.table === "projects")!;
      const builder = new AbilityBuilder(createMongoAbility);
      builder.can("read", "all");
      builder.can("update", "Workspace", { projects: { $elemMatch: {
        project_memberships: { $elemMatch: { userId: "alice", projectId: "atlas" } },
      } } });
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const service = new EntityService(database.withTrace(trace), entitySchemaService);
      const actor = new EntityAuthorizationService(defaultSeeds.users[0], "rebac", trace, () => builder.build());
      const eli = new EntityAuthorizationService(
        defaultSeeds.users.find(user => user.id === "eli")!,
        "rebac",
        trace,
        () => createMongoAbility([
          { action: "read", subject: "all" },
          { action: "update", subject: "Workspace", conditions: {
            projects: { $elemMatch: { project_memberships: { $elemMatch: { userId: "eli", projectId: "atlas" } } } },
          } },
        ]),
      );
      const membership = (op: EmbeddedEntitySaveInstruction) => ({
        field: "members",
        foreignKey: project.embeddings![0].foreignKeys[0],
        operations: [op],
      });
      const projectSection = (op: EmbeddedEntitySaveInstruction) => ({
        field: "projects",
        foreignKey: workspace.embeddings!.find(item => item.field === "projects")!.foreignKeys[0],
        operations: [{ action: "update" as const, key: { id: "atlas" }, children: [membership(op)] }],
      });
      const userSection = (id: string) => ({
        field: "people",
        foreignKey: workspace.embeddings!.find(item => item.field === "people")!.foreignKeys[0],
        operations: [{ action: "update" as const, key: { id }, data: { name: "Permitted" } }],
      });
      const removal = projectSection({ action: "delete", key: { projectId: "atlas", userId: "alice" } });
      const edit = userSection("alice");
      const grant = projectSection({ action: "create", data: { tenantId: "tenant-1", userId: "eli" } });
      const protectedEdit = userSection("eli");
      for (const { removalDraft, grantDraft } of [
        { removalDraft: [removal, edit], grantDraft: [grant, protectedEdit] },
        { removalDraft: [edit, removal], grantDraft: [protectedEdit, grant] },
      ]) {
        resultValue(await service.save("Workspace", {
          action: "update",
          key: { id: "platform" },
          children: removalDraft,
        }, actor));
        await expect(service.save("Workspace", {
          action: "update",
          key: { id: "platform" },
          children: [userSection("alice")],
        }, actor)).resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "save_entity", details: { action: "update" } } });
        await database.query("INSERT INTO project_memberships (\"projectId\", \"userId\", \"tenantId\") VALUES ('atlas', 'alice', 'tenant-1')");
        await database.query("UPDATE users SET name = 'Alice' WHERE id = 'alice'");
        await expect(service.save("Workspace", {
          action: "update",
          key: { id: "platform" },
          children: grantDraft,
        }, eli)).resolves.toMatchObject({ ok: false, error: { category: "access_denied", code: "save_entity", details: { action: "update" } } });
        expect((await database.query("SELECT * FROM project_memberships WHERE \"userId\" = 'eli'")).rows).toHaveLength(0);
      }
    }
    finally {
      await database.close();
    }
  });

  async function setup(extraSql = "", seeds: EntitySchemaSeeds = defaultSeeds) {
    const db = resultValue(await createPostgresDb(`${DEFAULT_SCHEMA_SQL}
    COMMENT ON TABLE users IS '@embed(project_memberships via "project_memberships_userId_fkey" as memberships)';
    ${extraSql}`, seeds));
    try {
      const entitySchemaService = createEntitySchemaService(db);
      const entitySchema = await entitySchemaService.load();
      function context(
        rules: (builder: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => void =
          ({ can }) => can("manage", "all"),
      ) {
        const builder = new AbilityBuilder(createMongoAbility);
        rules(builder);
        const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
        const service = new EntityService(db.withTrace(trace), entitySchemaService);
        const actor = new EntityAuthorizationService(defaultSeeds.users[0], "rebac", trace, () => builder.build());
        return { service, actor, trace };
      }
      function section(parent: string, operations: EmbeddedEntitySaveInstruction[]) {
        const entity = entitySchema.listEntityTypeMetadata().find(item => item.table === parent)!;
        const embedding = entity.embeddings![0];
        return { field: embedding.field, foreignKey: embedding.foreignKeys[0], operations };
      }
      return {
        db,
        entitySchema,
        context,
        section,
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
});

const projectNotesSql = `
  CREATE TABLE notes (
    code text PRIMARY KEY,
    "sourceProjectId" text NOT NULL CONSTRAINT notes_source_fk REFERENCES projects(id),
    "targetProjectId" text NOT NULL CONSTRAINT notes_target_fk REFERENCES projects(id),
    body text
  );
  COMMENT ON TABLE projects IS '@embed(notes via notes_source_fk as "sourceNotes", notes via notes_target_fk as "targetNotes") @bind("tenantId" = actor.tenantId)';
`;
const projectNotesSeeds = {
  ...defaultSeeds,
  notes: [{ code: "linked", sourceProjectId: "atlas", targetProjectId: "beacon", body: "Original" }],
};
