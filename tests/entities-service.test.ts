import { resultValue } from "./result-value.ts";
import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import type { EmbeddedEntitySaveInstruction, Row, ScenarioId } from "../src/app/domain.ts";
import { DEFAULT_READONLY_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema.ts";
import { EntityService } from "../src/api/app/services/EntityService.ts";
import { EntityAuthorizationService } from "../src/api/app/services/EntityAuthorizationService.ts";
import { createEntitySchemaService } from "./entity-schema-service.ts";
import type { ExecutionTrace } from "../src/api/app/trace.ts";
import { openTestDatabase } from "./postgres-db.ts";

describe(EntityService.name, () => {
  const permissions = (update: boolean, remove: boolean) => ({
    read: { allowed: true, defaultFieldAllowed: true, fields: {} },
    update: { allowed: update, defaultFieldAllowed: update, fields: {} },
    delete: remove,
  });
  it("generates partial record schemas and validates fields before saving", async () => {
    await using fixture = await setup(({ can }) => can("manage", "Document"), "rebac", `
      ALTER TABLE documents ADD COLUMN revision integer NOT NULL DEFAULT 1,
        ADD COLUMN enabled boolean NOT NULL DEFAULT false,
        ADD COLUMN scores integer[], ADD COLUMN amount numeric(10, 2);
    `);
    const { entitySchema, service, actor, trace } = fixture;
    const schema = entitySchema.getEntityTypeOrThrow("Document").getValidationSchema();
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({ title: null, enabled: "true" })).toEqual({ title: null, enabled: true });
    const tableType = entitySchema.getEntityTypeOrThrow("documents");
    expect(tableType.getValidationSchema().parse({ revision: 2 })).toEqual({ revision: 2 });
    const invalid: Row[] = [
      { unknown: "value" },
      { title: 1 },
      { revision: null },
      { revision: 1.5 },
      { revision: "2" },
      { enabled: "maybe" },
      { state: "unknown" },
      { scores: [1, "bad"] },
      { amount: "bad" },
      { payload: "invalid JSON" },
    ];
    for (const data of invalid) {
      expect(schema.safeParse(data).success).toBe(false);
      await expect(service.save("Document", { action: "create", data }, actor)).resolves.toMatchObject({ ok: false, error: { code: "entity_data_invalid" } });
    }
    expect(trace.authorization).toEqual(invalid.map(() =>
      expect.objectContaining({ stage: "type", action: "create", allowed: true })));
    expect(trace.sql.some(item => /^(INSERT|UPDATE|DELETE)/.test(item.sql))).toBe(false);
    expect(resultValue(await service.save("Document", {
      action: "create",
      data: { enabled: true, scores: [1, 2], amount: "12.30", payload: { label: "test" } },
    }, actor)).props).toMatchObject({ enabled: true, revision: 1, scores: [1, 2], amount: "12.30", payload: { label: "test" } });
  });

  it("filters numeric primary keys and individual composite key columns", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Item", { tenant: "a" });
      can("update", "Item", { code: 2 });
      can("read", "DocumentGrant");
    }, "abac", `
      CREATE TABLE items (code integer PRIMARY KEY, tenant text);
      INSERT INTO items VALUES (1, 'a'), (2, 'a'), (3, 'b'), (4, 'a');
    `);
    const { entitySchema, service, actor } = fixture;
    const items = resultValue(await service.list("Item", actor, { key: ["1", "2", "3"] }));
    const itemType = entitySchema.getEntityType("Item");
    expect(items[0]?.type).toBe(itemType);
    expect(items[1]?.type).toBe(itemType);
    expect(resultValue(await service.get("items", { code: 1 }, actor)).type).toBe(itemType);
    expect(items.map(({ props }) => props)).toEqual([
      { code: 1, tenant: "a", $permissions: permissions(false, false) },
      { code: 2, tenant: "a", $permissions: permissions(true, false) },
    ]);
    await expect(service.list("DocumentGrant", actor, { key: ["allowed"] }))
      .resolves.toMatchObject({ ok: false, error: { code: "composite_key_filter" } });
    expect(resultValue(await service.list("DocumentGrant", actor, { document_id: ["allowed"], user_id: ["alice"] })).map(({ props }) => props))
      .toEqual([expect.objectContaining({ document_id: "allowed", user_id: "alice" })]);
  });

  it("checks current and proposed attributes and guards the update in SQL", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("update", "Document", { tenant: "a" });
      cannot("update", "Document", { state: "published" });
    });
    const { db, service, actor, trace } = fixture;
    await expect(service.save("Document", { action: "update", key: { id: "blocked" }, data: { tenant: "a" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    await expect(service.save("Document", { action: "update", key: { id: "allowed" }, data: { tenant: "b" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    await expect(service.save("Document", { action: "update", key: { id: "allowed" }, data: { state: "published" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    const guardedUpdates = () => trace.sql.filter(item => /\bUPDATE "documents"/.test(item.sql));
    expect(guardedUpdates()).toHaveLength(2);
    expect(guardedUpdates().every(item => item.sql.startsWith("WITH \"__proposed\" AS"))).toBe(true);
    expect((await db.query("SELECT tenant, state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ tenant: "a", state: "draft" }]);
    expect((await db.query("SELECT tenant FROM documents WHERE id = 'blocked'")).rows)
      .toEqual([{ tenant: "b" }]);
    expect(resultValue(await service.save("Document", { action: "update", key: { id: "allowed" }, data: { title: "Changed" } }, actor)).props)
      .toMatchObject({ title: "Changed", tenant: "a", state: "draft" });
    expect(trace.sql.filter(item => item.sql === "ROLLBACK")).toHaveLength(3);
    expect(guardedUpdates()).toHaveLength(3);
    const updateChecks = trace.authorization.filter(item => item.action === "update");
    expect(updateChecks).toHaveLength(17);
    expect(updateChecks.filter(item => item.stage === "type")).toHaveLength(4);
    expect(updateChecks.every(item => item.stage === "sql-filter" || (item.stage === "type" && item.allowed))).toBe(true);
    expect(trace.authorization).toContainEqual(expect.objectContaining({
      action: "read",
      stage: "type",
      allowed: true,
    }));
  });

  it("uses nested relationships and composite joins for reads, updates and UI permissions", async () => {
    await using fixture = await setup(({ can }) => {
      can(["read", "update"], "Document", {
        grants: { $elemMatch: {
          user_id: "alice",
          grant_tags: { $elemMatch: { tag: "edit" } },
        } },
      });
    }, "abac");
    const { service, actor, trace } = fixture;
    expect(resultValue(await service.list("Document", actor)).map(({ props }) => props)).toEqual([
      expect.objectContaining({ id: "allowed", $permissions: permissions(true, false) }),
    ]);
    expect(trace.sql).toHaveLength(1);
    expect(resultValue(await service.get("Document", { id: "allowed" }, actor)).props).toMatchObject({
      $permissions: permissions(true, false),
    });
    expect(trace.sql).toHaveLength(2);
    await expect(service.get("Document", { id: "blocked" }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "read_entity" } });
    await expect(service.save("Document", { action: "update", key: { id: "blocked" }, data: { title: "Denied" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Updating Document denied." } });
    expect(resultValue(await service.save("Document", { action: "update", key: { id: "allowed" }, data: { title: "Updated" } }, actor)).props)
      .toMatchObject({ title: "Updated" });
    expect(trace.authorization.some(item => item.stage === "object")).toBe(false);
  });

  it("rejects implicitly forbidden fields and preserves omitted fields", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("update", "Document", ["title", "payload"], {
        grants: { $elemMatch: { grant_tags: { $elemMatch: { tag: "edit" } } } },
      });
    });
    const { db, service, actor, trace } = fixture;
    const data = { title: "Changed", payload: { changed: true }, tenant: "b", state: "published" };
    await expect(service.save("Document", { action: "update", key: { id: "blocked" }, data }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    expect(trace.authorization.filter(item => item.stage === "sql-filter")).toMatchObject([
      { use: { clause: "WHERE" } },
      { use: { clause: "WHERE" }, fields: ["title", "payload"] },
      { use: { clause: "WHERE" }, defaultFieldOnly: true },
    ]);
    await expect(service.save("Document", { action: "update", key: { id: "allowed" }, data }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    expect((await db.query("SELECT title, payload, tenant, state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ title: "Allowed", payload: {}, tenant: "a", state: "draft" }]);
    expect(resultValue(await service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data: { title: "Changed", payload: { changed: true } },
    }, actor)).props).toMatchObject({ title: "Changed", payload: { changed: true }, tenant: "a", state: "draft" });
    expect((await db.query("SELECT title, payload, tenant, state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ title: "Changed", payload: { changed: true }, tenant: "a", state: "draft" }]);
  });

  it("updates all mutable fields when the update rule has no field restriction", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("update", "Document");
    });
    const { db, service, actor } = fixture;
    const data = { title: "Changed", payload: { changed: true }, tenant: "b", state: "published" };
    expect(resultValue(await service.save("Document", { action: "update", key: { id: "allowed" }, data }, actor)).props)
      .toMatchObject(data);
    expect((await db.query("SELECT title, payload, tenant, state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([data]);
  });

  it("validates fields before rejecting explicitly forbidden updates", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("update", "Document");
      cannot("update", "Document", ["tenant", "state"]);
    });
    const { db, service, actor } = fixture;
    await expect(service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data: { title: "Changed", tenant: "b", state: "invalid" },
    }, actor)).resolves.toMatchObject({ ok: false, error: { code: "entity_data_invalid" } });
    const forbidden: Row[] = [
      { title: "Changed", tenant: "b" },
      { tenant: "b", state: "published" },
      { tenant: "a" },
    ];
    for (const data of forbidden) {
      await expect(service.save("Document", { action: "update", key: { id: "allowed" }, data }, actor))
        .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    }
    expect((await db.query("SELECT title, tenant, state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ title: "Allowed", tenant: "a", state: "draft" }]);
    expect(resultValue(await service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data: { title: "Changed" },
    }, actor)).props).toMatchObject({ title: "Changed", tenant: "a", state: "draft" });
  });

  it.each([
    { mode: "grants", rules: ({ can }: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => {
      can("read", "Document");
      can("update", "Document", "state");
      can("update", "Document", "title", { state: "published" });
    } },
    { mode: "denials", rules: ({ can, cannot }: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => {
      can("read", "Document");
      can("update", "Document");
      cannot("update", "Document", "title", { state: "draft" });
    } },
  ])("evaluates conditional field $mode against current and proposed attributes", async ({ rules }) => {
    await using fixture = await setup(rules);
    const { db, service, actor } = fixture;
    await expect(service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data: { title: "Changed", state: "published" },
    }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    expect((await db.query("SELECT title, state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ title: "Allowed", state: "draft" }]);
    resultValue(await service.save("Document", { action: "update", key: { id: "allowed" }, data: { state: "published" } }, actor));
    await expect(service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data: { title: "Changed", state: "draft" },
    }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    expect((await db.query("SELECT title, state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ title: "Allowed", state: "published" }]);
    expect(resultValue(await service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data: { title: "Changed" },
    }, actor)).props).toMatchObject({ title: "Changed", state: "published" });
  });

  it.each([
    { mode: "allowlist", rules: ({ can }: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => {
      can("read", "Document");
      can("update", "Document", ["title", "notes", "notes.id", "notes.title", "notes.tags.label"]);
    } },
    { mode: "denylist", rules: ({ can, cannot }: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => {
      can("read", "Document");
      can("update", "Document");
      cannot("update", "Document", ["notes.private", "notes.tags.private"]);
    } },
  ])("applies $mode root field rules to embedded drafts", async ({ rules }) => {
    await using fixture = await setupEmbeddedDraft(rules);
    const { db, draft } = fixture;
    const rootBefore = await db.query("SELECT * FROM documents WHERE id = 'allowed'");
    const before = await db.query("SELECT * FROM notes ORDER BY id");
    const tagsBefore = await db.query("SELECT * FROM note_tags ORDER BY id");
    await expect(draft({ nested: { private: "changed" } })).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    for (const fields of [
      { create: { private: "changed" } },
      { update: { private: "changed" } },
      { nested: { private: "changed" } },
    ]) {
      await expect(draft(fields, { title: "Changed root" })).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
      expect((await db.query("SELECT * FROM documents WHERE id = 'allowed'")).rows).toEqual(rootBefore.rows);
      expect((await db.query("SELECT * FROM notes ORDER BY id")).rows).toEqual(before.rows);
      expect((await db.query("SELECT * FROM note_tags ORDER BY id")).rows).toEqual(tagsBefore.rows);
    }
    resultValue(await draft({}, { title: "Changed root" }));
    expect((await db.query("SELECT title FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ title: "Changed root" }]);
    expect((await db.query("SELECT id, title, private FROM notes ORDER BY id")).rows).toEqual([
      { id: "created", title: "New", private: "default" },
      { id: "existing", title: "Changed", private: "original" },
    ]);
    expect((await db.query("SELECT label, private FROM note_tags WHERE id = 'tag'")).rows)
      .toEqual([{ label: "Changed", private: "original" }]);
  });

  it("applies unrestricted root field rules to embedded drafts", async () => {
    await using fixture = await setupEmbeddedDraft(({ can }) => {
      can("read", "Document");
      can("update", "Document");
    });
    const { db, draft } = fixture;
    resultValue(await draft({
      create: { private: "changed" },
      update: { private: "changed" },
      nested: { private: "changed" },
    }, { title: "Changed root" }));
    expect((await db.query("SELECT title FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ title: "Changed root" }]);
    expect((await db.query("SELECT id, title, private FROM notes ORDER BY id")).rows).toEqual([
      { id: "created", title: "New", private: "changed" },
      { id: "existing", title: "Changed", private: "changed" },
    ]);
    expect((await db.query("SELECT label, private FROM note_tags WHERE id = 'tag'")).rows)
      .toEqual([{ label: "Changed", private: "changed" }]);
  });

  it("returns only readable root and nested fields from list, get and save", async () => {
    await using fixture = await setupEmbeddedDraft(({ can }) => {
      can("read", "Document", ["title", "notes.title", "notes.tags.label"]);
      can("update", "Document");
    });
    const { service, actor, draft } = fixture;
    const $permissions = {
      ...permissions(true, false),
      read: {
        allowed: true,
        defaultFieldAllowed: false,
        fields: { "title": true, "notes.title": true, "notes.tags.label": true },
      },
    };
    const expected = {
      title: "Allowed",
      notes: [{ title: "Old", tags: [{ label: "Old" }] }, { title: "Old", tags: [] }],
      $permissions,
    };

    expect(resultValue(await service.list("Document", actor, { key: ["allowed"] }))
      .map(({ props }) => props)).toEqual([expected]);
    expect(resultValue(await service.get("Document", { id: "allowed" }, actor)).props)
      .toEqual(expected);
    expect(resultValue(await draft({}, { title: "Changed root" })).props).toEqual({
      title: "Changed root",
      notes: [{ title: "New", tags: [] }, { title: "Changed", tags: [{ label: "Changed" }] }],
      $permissions,
    });
  });

  it("adds records with defaults and removes records with collection permission", async () => {
    await using fixture = await setupNotes("notes");
    const { service, actor, save } = fixture;
    const { props } = resultValue(await service.get("Document", { id: "allowed" }, actor));
    expect(props.$permissions?.update)
      .toEqual({ allowed: true, defaultFieldAllowed: false, fields: { notes: true } });
    await expect(save({ action: "update", key: { id: "existing" }, data: { title: "Changed" } }))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    await expect(save({ action: "create", data: { title: "New" } }))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    const created = resultValue(await save({ action: "create" })).props;
    expect(created.notes).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Default" })]));
    const removed = resultValue(await save({ action: "delete", key: { id: "existing" } })).props;
    expect(removed.notes).toEqual([expect.objectContaining({ title: "Default" })]);
  });

  it("edits existing records but denies additions and removals with individual field permission", async () => {
    await using fixture = await setupNotes("notes.title");
    const { service, actor, save } = fixture;
    const { props } = resultValue(await service.get("Document", { id: "allowed" }, actor));
    expect(props.$permissions?.update)
      .toEqual({ allowed: true, defaultFieldAllowed: false, fields: { "notes.title": true } });
    await expect(save({ action: "create", data: { title: "New" } })).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    await expect(save({ action: "create" })).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    await expect(save({ action: "delete", key: { id: "existing" } })).resolves.toMatchObject({
      ok: false,
      error: { code: "save_entity", details: { action: "update" } },
    });
    const updated = resultValue(await save({ action: "update", key: { id: "existing" }, data: { title: "Changed" } })).props;
    expect(updated.notes).toEqual([expect.objectContaining({ id: "existing", title: "Changed" })]);
  });

  it("adds, edits and removes embedded records with a collection wildcard", async () => {
    await using fixture = await setupNotes("notes.*");
    const { service, actor, save } = fixture;
    const { props } = resultValue(await service.get("Document", { id: "allowed" }, actor));
    expect(props.$permissions?.update)
      .toEqual({ allowed: true, defaultFieldAllowed: false, fields: {
        "notes": true,
        "notes.title": true,
        "notes.id": true,
        "notes.document_id": true,
      } });
    const changed = resultValue(await save(
      { action: "create", data: { title: "New" } },
      { action: "update", key: { id: "existing" }, data: { title: "Changed" } },
    )).props;
    expect(changed.notes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "existing", title: "Changed" }),
      expect.objectContaining({ title: "New" }),
    ]));
    const removed = resultValue(await save({ action: "delete", key: { id: "existing" } })).props;
    expect(removed.notes).toEqual([expect.objectContaining({ title: "New" })]);
  });

  it("requires collection permissions at the nested operation's own path", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("update", "Document", "notes.tags.*", { tenant: "a" });
      cannot("update", "Document", "notes.tags", { state: "published" });
    }, "rebac", `
      CREATE TABLE notes (id text PRIMARY KEY, document_id text REFERENCES documents(id));
      CREATE TABLE note_tags (id text PRIMARY KEY, note_id text REFERENCES notes(id), label text);
      COMMENT ON TABLE documents IS '@embed(notes via notes_document_id_fkey as notes)';
      COMMENT ON TABLE notes IS '@embed(note_tags via note_tags_note_id_fkey as tags)';
      INSERT INTO notes VALUES ('note', 'allowed'), ('blocked-note', 'blocked');
      INSERT INTO note_tags VALUES ('tag', 'note', 'Original');
    `);
    const { db, service, actor, entitySchema } = fixture;
    const notesKey = entitySchema.getEntityTypeOrThrow("Document").metadata.embeddings![0].foreignKeys[0];
    const tagsKey = entitySchema.getEntityTypeOrThrow("Note").metadata.embeddings![0].foreignKeys[0];
    const save = (id: string, noteId: string, operations: EmbeddedEntitySaveInstruction[]) => service.save("Document", {
      action: "update",
      key: { id },
      children: [{ field: "notes", foreignKey: notesKey, operations: [{
        action: "update",
        key: { id: noteId },
        children: [{ field: "tags", foreignKey: tagsKey, operations }],
      }] }],
    }, actor);
    const add = { action: "create" as const, data: { id: "new", label: "New" } };
    const edit = { action: "update" as const, key: { id: "tag" }, data: { label: "Changed" } };
    const remove = { action: "delete" as const, key: { id: "tag" } };
    await expect(save("blocked", "blocked-note", [add])).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    await expect(service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      children: [{ field: "notes", foreignKey: notesKey, operations: [{ action: "create", data: { id: "another" } }] }],
    }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    resultValue(await save("allowed", "note", [add, edit, remove]));
    expect((await db.query("SELECT id, label FROM note_tags")).rows).toEqual([{ id: "new", label: "New" }]);
    await db.query("UPDATE documents SET state = 'published' WHERE id = 'allowed'");
    const editNew = { action: "update" as const, key: { id: "new" }, data: { label: "Edited" } };
    const removeNew = { action: "delete" as const, key: { id: "new" } };
    await expect(save("allowed", "note", [editNew, removeNew])).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    expect((await db.query("SELECT id, label FROM note_tags")).rows).toEqual([{ id: "new", label: "New" }]);
    resultValue(await save("allowed", "note", [editNew]));
    expect((await db.query("SELECT id, label FROM note_tags")).rows).toEqual([{ id: "new", label: "Edited" }]);
  });

  it("checks embedded field permissions against proposed root attributes", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("update", "Document");
      cannot("update", "Document", "notes.title", { state: "published" });
    }, "rebac", `
      CREATE TABLE notes (id text PRIMARY KEY, document_id text REFERENCES documents(id), title text);
      COMMENT ON TABLE documents IS '@embed(notes via notes_document_id_fkey as notes)';
      INSERT INTO notes VALUES ('note', 'allowed', 'Original');
    `);
    const { db, entitySchema, service, actor } = fixture;
    const foreignKey = entitySchema.getEntityTypeOrThrow("Document").metadata.embeddings![0].foreignKeys[0];
    const children = [{ field: "notes", foreignKey, operations: [{
      action: "update" as const,
      key: { id: "note" },
      data: { title: "Changed" },
    }] }];
    await expect(service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data: { state: "published" },
      children,
    }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    expect((await db.query("SELECT state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ state: "draft" }]);
    expect((await db.query("SELECT title FROM notes WHERE id = 'note'")).rows)
      .toEqual([{ title: "Original" }]);
    resultValue(await service.save("Document", { action: "update", key: { id: "allowed" }, children }, actor));
    expect((await db.query("SELECT title FROM notes WHERE id = 'note'")).rows)
      .toEqual([{ title: "Changed" }]);
  });

  it("evaluates relational field restrictions against the starting database state", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("update", "Document");
      cannot("update", "Document", ["title", "notes.title"], {
        notes: { $elemMatch: { title: "Locked" } },
      });
    }, "rebac", `
      CREATE TABLE notes (id text PRIMARY KEY, document_id text REFERENCES documents(id), title text);
      COMMENT ON TABLE documents IS '@embed(notes via notes_document_id_fkey as notes)';
      INSERT INTO notes VALUES ('note', 'allowed', 'Original');
    `);
    const { db, entitySchema, service, actor } = fixture;
    const foreignKey = entitySchema.getEntityTypeOrThrow("Document").metadata.embeddings![0].foreignKeys[0];
    const edit = { action: "update" as const, key: { id: "note" }, data: { title: "Changed" } };
    const create = { action: "create" as const, data: { id: "lock", title: "Locked" } };
    const remove = { action: "delete" as const, key: { id: "lock" } };
    for (const { creating, removing } of [
      { creating: [create, edit], removing: [remove, edit] },
      { creating: [edit, create], removing: [edit, remove] },
    ]) {
      resultValue(await service.save("Document", {
        action: "update",
        key: { id: "allowed" },
        data: { title: "Changed" },
        children: [{ field: "notes", foreignKey, operations: creating }],
      }, actor));
      await expect(service.save("Document", {
        action: "update",
        key: { id: "allowed" },
        data: { title: "Denied" },
        children: [{ field: "notes", foreignKey, operations: removing }],
      }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
      expect((await db.query("SELECT title FROM documents WHERE id = 'allowed'")).rows)
        .toEqual([{ title: "Changed" }]);
      expect((await db.query("SELECT id, title FROM notes ORDER BY id")).rows)
        .toEqual([{ id: "lock", title: "Locked" }, { id: "note", title: "Changed" }]);
      resultValue(await service.save("Document", {
        action: "update",
        key: { id: "allowed" },
        children: [{ field: "notes", foreignKey, operations: [remove] }],
      }, actor));
    }
  });

  it("projects scalar permissions with independent parameters and boolean results", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document", { tenant: "a" });
      can("update", "Document", { title: "Allowed" });
      can("delete", "Document", { state: "published" });
    });
    const { db, service, actor, trace } = fixture;
    await db.query("INSERT INTO documents (id, title, state) VALUES ('nullable', NULL, 'published')");
    expect(resultValue(await service.list("documents", actor)).map(({ props }) => props)).toEqual([
      expect.objectContaining({ id: "allowed", $permissions: permissions(true, false) }),
      expect.objectContaining({ id: "nullable", $permissions: permissions(false, true) }),
    ]);
    expect(trace.sql).toHaveLength(1);
    expect(trace.sql[0].params).toEqual(["a", "a", "a", "Allowed", "Allowed", "published"]);
    expect(resultValue(await service.get("Document", { id: "nullable" }, actor)).props).toMatchObject({
      $permissions: permissions(false, true),
    });
    expect(trace.sql).toHaveLength(2);
    expect(trace.sql[1].params).toEqual(["nullable", "a", "a", "a", "Allowed", "Allowed", "published"]);
  });

  it("preserves fieldless record grants when all concrete fields are denied", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document", "title");
      cannot("read", "Document", "title");
      can("read", "Document", ["id", "title"], { title: "Allowed" });
      can("update", "Document", "title", { title: "Allowed" });
    });
    const { db, service, actor } = fixture;
    await db.query("INSERT INTO documents (id, title) VALUES ('nullable', NULL)");
    const rows = resultValue(await service.list("Document", actor)).map(({ props }) => props);
    const readable = {
      id: "allowed",
      title: "Allowed",
      $permissions: {
        read: { allowed: true, defaultFieldAllowed: false, fields: { id: true, title: true } },
        update: { allowed: true, defaultFieldAllowed: false, fields: { title: true } },
        delete: false,
      },
    };
    const unreadable = {
      $permissions: {
        read: { allowed: true, defaultFieldAllowed: false, fields: { id: false, title: false } },
        update: { allowed: false, defaultFieldAllowed: false, fields: { title: false } },
        delete: false,
      },
    };
    expect(rows).toEqual([readable, unreadable, unreadable]);
    expect(resultValue(await service.get("Document", { id: "blocked" }, actor)).props)
      .toEqual(unreadable);
  });

  it("computes a conditional default and only sends fields affected by scoped rules to SQL", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document", { tenant: "a" });
      can("read", "Document", "id");
      cannot("read", "Document", "title", { title: "Allowed" });
    });
    const { service, actor, trace } = fixture;
    const rows = resultValue(await service.list("Document", actor)).map(({ props }) => props);
    expect(rows.map(row => row.$permissions?.read)).toEqual([
      { allowed: true, defaultFieldAllowed: true, fields: { id: true, title: false } },
      { allowed: true, defaultFieldAllowed: false, fields: { id: true, title: false } },
    ]);
    expect(trace.sql).toHaveLength(1);
    expect(trace.sql[0].params.filter(Array.isArray)).toEqual([["id"], ["title"]]);
  });

  it("shares SQL predicates across fields with identical ordered rules", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("update", "Document", ["title", "state", "payload"], {
        grants: { $elemMatch: { user_id: "alice", grant_tags: { $elemMatch: { tag: "edit" } } } },
      });
      cannot("update", "Document", "title", { title: "Allowed" });
    });
    const { service, actor, trace } = fixture;
    const rows = resultValue(await service.list("Document", actor)).map(({ props }) => props);
    expect(rows.map(row => row.$permissions?.update)).toEqual([
      {
        allowed: true,
        defaultFieldAllowed: false,
        fields: { title: false, state: true, payload: true },
      },
      {
        allowed: false,
        defaultFieldAllowed: false,
        fields: { title: false, state: false, payload: false },
      },
    ]);
    expect(trace.sql).toHaveLength(1);
    expect(trace.sql[0].params.filter(Array.isArray)).toEqual([["title"], ["state", "payload"]]);
    expect(trace.sql[0].params.filter(value => value === "edit")).toHaveLength(3);
    expect(trace.authorization.filter(item => item.stage === "sql-filter")).toMatchObject([
      { action: "read", use: { clause: "WHERE" } },
      { action: "read", use: { clause: "SELECT", permission: "allowed" } },
      { action: "read", use: { clause: "SELECT", permission: "defaultFieldAllowed" }, defaultFieldOnly: true },
      { action: "update", use: { clause: "SELECT", permission: "allowed" } },
      { action: "update", use: { clause: "SELECT", permission: "defaultFieldAllowed" }, defaultFieldOnly: true },
      { action: "update", use: { clause: "SELECT", permission: "fields" }, fields: ["title"] },
      { action: "update", use: { clause: "SELECT", permission: "fields" }, fields: ["state", "payload"] },
      { action: "delete", use: { clause: "SELECT", permission: "action" } },
    ]);
    expect(resultValue(await service.get("Document", { id: "allowed" }, actor)).props).toEqual(rows[0]);
    expect(trace.sql[1].params.filter(Array.isArray)).toEqual([["title"], ["state", "payload"]]);
  });

  it("loads complete aggregate embeddings using only root permissions", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document", { tenant: "a" });
      can("update", "Document", { title: "Allowed" });
    }, "rebac", `
      ALTER TABLE documents ADD UNIQUE (tenant, title);
      CREATE TABLE notes (
        code text PRIMARY KEY, document_id text REFERENCES documents(id),
        tenant text, title text, visible boolean NOT NULL,
        FOREIGN KEY (tenant, title) REFERENCES documents(tenant, title)
      );
      COMMENT ON TABLE documents IS '@embed(document_grants via document_grants_document_id_fkey as grants, notes via notes_document_id_fkey as notes, notes via notes_tenant_title_fkey as "classifiedNotes")';
      COMMENT ON TABLE document_grants IS '@embed(grant_tags via grant_tags_document_id_user_id_fkey as tags)';
      INSERT INTO documents (id, tenant, title) VALUES
        ('empty', 'a', 'Empty'), ('same-title', 'b', 'Allowed');
      INSERT INTO document_grants VALUES ('allowed', 'bob'), ('allowed', 'hidden');
      INSERT INTO notes VALUES
        ('both', 'allowed', 'a', 'Allowed', true),
        ('composite', NULL, 'a', 'Allowed', true),
        ('hidden', 'allowed', NULL, NULL, false),
        ('unrelated', 'blocked', NULL, NULL, true);
      ALTER TABLE notes ADD previous text REFERENCES notes(code);
      COMMENT ON TABLE notes IS '@embed(notes via notes_previous_fkey as history)';
    `);
    const { service, actor, trace } = fixture;
    const rows = resultValue(await service.list("Document", actor)).map(({ props }) => props);
    expect(rows).toEqual([
      expect.objectContaining({
        id: "allowed",
        $permissions: permissions(true, false),
        grants: [
          {
            document_id: "allowed",
            user_id: "alice",
            tags: [{ document_id: "allowed", user_id: "alice", tag: "edit" }],
          },
          { document_id: "allowed", user_id: "bob", tags: [] },
          { document_id: "allowed", user_id: "hidden", tags: [] },
        ],
        notes: [
          {
            code: "both",
            document_id: "allowed",
            tenant: "a",
            title: "Allowed",
            visible: true,
            previous: null,
          },
          {
            code: "hidden",
            document_id: "allowed",
            tenant: null,
            title: null,
            visible: false,
            previous: null,
          },
        ],
        classifiedNotes: [
          { code: "both", document_id: "allowed", tenant: "a", title: "Allowed", visible: true, previous: null },
          { code: "composite", document_id: null, tenant: "a", title: "Allowed", visible: true, previous: null },
        ],
      }),
      expect.objectContaining({ id: "empty", grants: [], notes: [], classifiedNotes: [] }),
    ]);
    expect(trace.sql).toHaveLength(1);
    expect(trace.sql[0].sql).toContain("json_agg");
    expect(resultValue(await service.get("Document", { id: "allowed" }, actor)).props).toEqual(rows[0]);
    expect(trace.sql).toHaveLength(2);
    expect(trace.authorization.every(item => item.subject === "Document")).toBe(true);
    await expect(service.list("DocumentGrant", actor)).resolves.toMatchObject({ ok: false, error: { code: "direct_embedded_type_access" } });
    await expect(service.get("document_grants", { document_id: "allowed", user_id: "alice" }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "direct_embedded_type_access" } });
    await expect(service.delete("Note", { code: "both" }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "direct_embedded_type_access" } });
    expect(trace.sql).toHaveLength(2);

    const compositeReader = new EntityAuthorizationService(actor.identity, "rebac", trace, () => createMongoAbility([
      { action: "read", subject: "Document", conditions: {
        classifiedNotes: { $elemMatch: { code: "composite" } },
      } },
    ]));
    expect(resultValue(await service.list("Document", compositeReader)).map(({ props }) => props.id))
      .toEqual(["allowed"]);
  });

  it("executes relational deletes in SQL without a runtime object check", async () => {
    await using fixture = await setup(({ can }) => {
      can("delete", "Document", {
        grants: { $elemMatch: { grant_tags: { $elemMatch: { tag: "edit" } } } },
      });
    }, "abac");
    const { service, actor, db, trace } = fixture;
    await expect(service.delete("Document", { id: "blocked" }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "delete_entity" } });
    expect(resultValue(await service.delete("Document", { id: "allowed" }, actor))).toBeUndefined();
    expect((await db.query("SELECT id FROM documents")).rows).toEqual([{ id: "blocked" }]);
    expect(trace.authorization.map(item => item.stage))
      .toEqual(["type", "sql-filter", "type", "sql-filter"]);
    expect(trace.sql.filter(item => item.sql.startsWith("DELETE"))).toHaveLength(2);
  });

  it("preserves JSON column inputs in guarded inserts and updates", async () => {
    await using fixture = await setup(({ can }) => can("manage", "Document"));
    const { service, actor } = fixture;
    expect(resultValue(await service.save("Document", {
      action: "create",
      data: { id: "json", payload: "{\"created\":true}" },
    }, actor)).props).toMatchObject({ payload: { created: true } });
    expect(resultValue(await service.save("Document", {
      action: "update",
      key: { id: "json" },
      data: { payload: "{\"updated\":true}" },
    }, actor)).props).toMatchObject({ payload: { updated: true } });
  });

  it("rejects composite-key changes and accepts unchanged key fields", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "DocumentGrant");
      can("update", "DocumentGrant", {
        grant_tags: { $elemMatch: { tag: "edit" } },
      });
    });
    const { service, actor, db } = fixture;
    await expect(service.save("DocumentGrant", { action: "update", key: {
      document_id: "allowed",
      user_id: "alice",
    }, data: { user_id: "bob" } }, actor)).resolves.toMatchObject({ ok: false, error: { code: "immutable_key_changed", details: { field: "user_id" }, message: "DocumentGrant: Primary keys cannot be changed." } });
    expect((await db.query("SELECT user_id FROM document_grants WHERE document_id = 'allowed'"))
      .rows).toEqual([{ user_id: "alice" }]);
    expect(resultValue(await service.save("DocumentGrant", { action: "update", key: {
      document_id: "allowed",
      user_id: "alice",
    }, data: { user_id: "alice" } }, actor)).props).toMatchObject({ document_id: "allowed", user_id: "alice" });
  });

  it("returns a readback denial and rolls back an otherwise permitted write", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document", { state: "draft" });
      can("update", "Document");
    });
    const { db, service, actor } = fixture;

    const result = await service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data: { state: "published" },
    }, actor);
    expect(result).toMatchObject({
      ok: false,
      error: {
        category: "access_denied",
        code: "read_entity",
        details: { phase: "after_save" },
        message: "Reading Document denied.",
      },
    });
    expect((await db.query("SELECT state FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ state: "draft" }]);
  });

  it("sets fields explicitly permitted on create", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("create", "Document", ["id", "title", "state"]);
    });
    const { db, service, actor } = fixture;
    const data = { id: "created", title: "Created", state: "published" };
    expect(resultValue(await service.save("Document", { action: "create", data }, actor)).props).toMatchObject(data);
    expect((await db.query("SELECT id, title, state FROM documents WHERE id = 'created'")).rows)
      .toEqual([data]);
  });

  it("rejects implicitly forbidden create fields and defaults omitted fields", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("create", "Document", ["id", "title"]);
    });
    const { db, service, actor, trace } = fixture;
    for (const extra of [{ tenant: "b" }, { state: "draft" }] as Row[]) {
      const data = { id: "created", title: "Created", ...extra };
      await expect(service.save("Document", { action: "create", data }, actor))
        .resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    }
    expect((await db.query("SELECT id FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed" }, { id: "blocked" }]);
    const expected = { id: "created", title: "Created", tenant: "a", state: "draft" };
    expect(resultValue(await service.save("Document", { action: "create", data: { id: "created", title: "Created" } }, actor)).props)
      .toMatchObject(expected);
    expect((await db.query("SELECT id, title, tenant, state FROM documents WHERE id = 'created'")).rows)
      .toEqual([expected]);
    expect(trace.sql.slice(0, 3).map(item => item.sql)).toEqual([
      "BEGIN",
      expect.stringMatching(/^INSERT INTO.*SELECT.*WHERE/s),
      "ROLLBACK",
    ]);
  });

  it("rejects explicitly forbidden create fields when their condition matches the proposed record", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("create", "Document");
      cannot("create", "Document", ["tenant", "state"], { title: "Created" });
    });
    const { db, service, actor } = fixture;
    for (const extra of [{ tenant: "b" }, { state: "published" }] as Row[]) {
      await expect(service.save("Document", {
        action: "create",
        data: { id: "created", title: "Created", ...extra },
      }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    }
    expect((await db.query("SELECT id FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed" }, { id: "blocked" }]);
    const data = { id: "created", title: "Other", tenant: "b", state: "published" };
    expect(resultValue(await service.save("Document", { action: "create", data }, actor)).props).toMatchObject(data);
    expect((await db.query("SELECT id, title, tenant, state FROM documents WHERE id = 'created'")).rows)
      .toEqual([data]);
  });

  it("evaluates conditional field grants against omitted defaults", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("create", "Document", ["state"]);
      can("create", "Document", ["title"], { tenant: "a", state: "draft" });
    });
    const { service, actor, db } = fixture;
    await expect(service.save("Document", { action: "create", data: { title: "Denied", state: "published" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    expect((await db.query("SELECT id FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed" }, { id: "blocked" }]);
    expect(resultValue(await service.save("Document", { action: "create", data: { title: "Granted" } }, actor)).props)
      .toMatchObject({ title: "Granted", tenant: "a", state: "draft" });
  });

  it("evaluates create field conditions against existing database relationships", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("create", "Document", ["id"]);
      can("create", "Document", ["title"], { grants: { $elemMatch: { user_id: "alice" } } });
    }, "rebac", `
      ALTER TABLE document_grants DROP CONSTRAINT document_grants_document_id_fkey;
      INSERT INTO document_grants VALUES ('new', 'alice');
      ALTER TABLE document_grants ADD FOREIGN KEY (document_id) REFERENCES documents(id) NOT VALID;
    `);
    const { db, service, actor } = fixture;
    await expect(service.save("Document", { action: "create", data: { id: "missing", title: "Denied" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    expect((await db.query("SELECT id FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed" }, { id: "blocked" }]);
    expect(resultValue(await service.save("Document", { action: "create", data: { id: "new", title: "Granted" } }, actor)).props)
      .toMatchObject({ id: "new", title: "Granted" });
  });

  it("evaluates a volatile default once and preserves its value in the inserted record", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("create", "Document", ["title"], { revision: 1 });
    }, "rebac", `
      CREATE SEQUENCE revision_seq;
      ALTER TABLE documents ADD COLUMN revision integer DEFAULT nextval('revision_seq');
      ALTER SEQUENCE revision_seq RESTART WITH 1;
    `);
    const { db, service, actor } = fixture;
    expect(resultValue(await service.save("Document", { action: "create", data: { title: "Granted" } }, actor)).props)
      .toMatchObject({ title: "Granted", revision: 1 });
    expect((await db.query("SELECT last_value::int FROM revision_seq")).rows).toEqual([{ last_value: 1 }]);
  });

  it("rejects creation when every field is forbidden and rolls back the insert", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("create", "Document");
      cannot("create", "Document", ["id", "tenant", "title", "state", "payload"]);
    });
    const { db, service, actor } = fixture;
    await expect(service.save("Document", {
      action: "create",
      data: { id: "created", title: "Created" },
    }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    expect((await db.query("SELECT id FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed" }, { id: "blocked" }]);
  });

  it("allows an empty payload and rejects a payload containing only forbidden fields", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("create", "Document", ["title"]);
    });
    const { db, service, actor } = fixture;
    await expect(service.save("Document", { action: "create", data: { tenant: "b" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    expect((await db.query("SELECT id FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed" }, { id: "blocked" }]);
    expect(resultValue(await service.save("Document", { action: "create", data: {} }, actor)).props)
      .toMatchObject({ id: expect.any(String), title: "Untitled", tenant: "a", state: "draft" });
  });

  it("rejects a forbidden key before it can violate a unique constraint", async () => {
    await using fixture = await setup(({ can }) => can("create", "Document", ["title"]));
    const { db, service, actor } = fixture;
    await expect(service.save("Document", { action: "create", data: { id: "allowed", title: "Created" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    expect((await db.query("SELECT id, title FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed", title: "Allowed" }, { id: "blocked", title: "Blocked" }]);
  });

  it("checks create fields against the proposed record before triggers run", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("create", "Document");
      cannot("create", "Document", "tenant", { state: "published" });
    }, "rebac", `
      CREATE TABLE audit_log (id serial PRIMARY KEY, tenant text);
      CREATE FUNCTION publish_document() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO audit_log (tenant) VALUES (NEW.tenant);
        NEW.state := 'published';
        RETURN NEW;
      END $$;
      CREATE TRIGGER publish_document BEFORE INSERT ON documents
        FOR EACH ROW EXECUTE FUNCTION publish_document();
    `);
    const { db, service, actor } = fixture;
    const data = { id: "created", title: "Created", tenant: "b" };
    expect(resultValue(await service.save("Document", { action: "create", data }, actor)).props)
      .toMatchObject({ ...data, state: "published" });
    expect((await db.query("SELECT tenant FROM audit_log")).rows).toEqual([{ tenant: "b" }]);
    expect((await db.query("SELECT tenant, state FROM documents WHERE id = 'created'")).rows)
      .toEqual([{ tenant: "b", state: "published" }]);
  });

  it("rejects forbidden embedded create fields using root-relative permissions", async () => {
    await using fixture = await setup(({ can, cannot }) => {
      can("read", "Document");
      can("create", "Document", ["notes", "notes.id", "notes.title", "notes.private"]);
      cannot("create", "Document", "notes.private", { state: "draft" });
    }, "rebac", `
      CREATE TABLE notes (
        id text PRIMARY KEY, document_id text REFERENCES documents(id),
        title text, private text DEFAULT 'default'
      );
      COMMENT ON TABLE documents IS '@embed(notes via notes_document_id_fkey as notes)';
    `);
    const { db, entitySchema, service, actor } = fixture;
    const foreignKey = entitySchema.getEntityTypeOrThrow("Document").metadata.embeddings![0].foreignKeys[0];
    for (const [data, note] of [
      [{ title: "Forbidden root title" }, { id: "note", title: "Allowed" }],
      [{}, { id: "note", title: "Allowed", private: "Forbidden" }],
    ] as [Row, Row][]) {
      await expect(service.save("Document", {
        action: "create",
        data,
        children: [{ field: "notes", foreignKey, operations: [
          { action: "create", data: { id: "first", title: "Allowed" } },
          { action: "create", data: note },
        ] }],
      }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
      expect((await db.query("SELECT id FROM documents ORDER BY id")).rows)
        .toEqual([{ id: "allowed" }, { id: "blocked" }]);
      expect((await db.query("SELECT * FROM notes")).rows).toEqual([]);
    }
    const created = resultValue(await service.save("Document", {
      action: "create",
      children: [{ field: "notes", foreignKey, operations: [{
        action: "create",
        data: { id: "note", title: "Allowed" },
      }] }],
    }, actor)).props;
    expect(created).toMatchObject({ title: "Untitled", notes: [{ id: "note", title: "Allowed", private: "default" }] });
    expect((await db.query("SELECT document_id, title, private FROM notes WHERE id = 'note'")).rows)
      .toEqual([{ document_id: created.id, title: "Allowed", private: "default" }]);
  });

  it("requires collection permission when creating an aggregate with embedded records", async () => {
    await using fixture = await setup(({ can }) => {
      can("create", "Document", ["notes.id", "notes.title"]);
    }, "rebac", `
      CREATE TABLE notes (id text PRIMARY KEY, document_id text REFERENCES documents(id), title text);
      COMMENT ON TABLE documents IS '@embed(notes via notes_document_id_fkey as notes)';
    `);
    const { db, entitySchema, service, actor } = fixture;
    const foreignKey = entitySchema.getEntityTypeOrThrow("Document").metadata.embeddings![0].foreignKeys[0];
    await expect(service.save("Document", {
      action: "create",
      children: [{ field: "notes", foreignKey, operations: [{
        action: "create",
        data: { id: "note", title: "Allowed" },
      }] }],
    }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    expect((await db.query("SELECT id FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed" }, { id: "blocked" }]);
    expect((await db.query("SELECT * FROM notes")).rows).toEqual([]);
  });

  it("checks inserted defaults and trigger results, rolling back denied inserts", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("create", "Document", { tenant: "a", state: "draft" });
    });
    const { db, service, actor, trace } = fixture;
    await db.exec(`
      CREATE FUNCTION rewrite_tenant() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.title = 'Rewritten' THEN NEW.tenant := 'b'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER rewrite_tenant BEFORE INSERT ON documents
        FOR EACH ROW EXECUTE FUNCTION rewrite_tenant();
    `);
    expect(resultValue(await service.save("Document", { action: "create", data: {} }, actor)).props)
      .toMatchObject({ id: expect.any(String), tenant: "a", state: "draft" });
    for (const data of [{ title: "Denied", tenant: "b" }, { title: "Rewritten" }] as Row[]) {
      await expect(service.save("Document", { action: "create", data }, actor)).resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    }
    expect((await db.query("SELECT count(*)::int AS count FROM documents")).rows)
      .toEqual([{ count: 3 }]);
    expect(trace.sql.filter(item => item.sql === "ROLLBACK")).toHaveLength(2);
    const createChecks = trace.authorization.filter(item => item.action === "create");
    expect(createChecks).toHaveLength(8);
    expect(createChecks.filter(item => item.stage === "type")).toHaveLength(3);
    expect(createChecks.every(item => item.stage === "sql-filter" || (item.stage === "type" && item.allowed))).toBe(true);
    expect(trace.authorization).toContainEqual(expect.objectContaining({
      action: "read",
      stage: "type",
      allowed: true,
    }));
    const inserts = trace.sql.filter(item => item.sql.startsWith("INSERT"));
    expect(inserts).toHaveLength(3);
    expect(inserts.every(item => item.sql.includes("SELECT") && item.sql.includes("WHERE"))).toBe(true);
  });

  it("requires create relationship permissions before insertion", async () => {
    await using fixture = await setup(({ can }) => {
      can("create", "Document", { grants: { $elemMatch: { user_id: "alice" } } });
    });
    const { db, service, actor } = fixture;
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
    await expect(service.save("Document", { action: "create", data: { title: "Granted" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    await expect(service.save("Document", { action: "create", data: { title: "Denied" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    expect((await db.query("SELECT * FROM documents WHERE title IN ('Granted', 'Denied')")).rows)
      .toHaveLength(0);
    expect((await db.query("SELECT * FROM document_grants")).rows).toHaveLength(2);
  });

  it("short-circuits record operations without a type grant in SQL", async () => {
    await using fixture = await setup(() => {});
    const { db, service, actor, trace } = fixture;
    await expect(service.save("Document", { action: "update", key: { id: "allowed" }, data: { title: "Denied" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Updating Document denied." } });
    await expect(service.get("Document", { id: "allowed" }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "read_entity", message: "Reading Document denied." } });
    await expect(service.save("Document", { action: "create", data: { title: "Denied" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity", message: "Creating Document denied." } });
    expect(trace.authorization).toEqual(["update", "read", "create"].map(action =>
      expect.objectContaining({ stage: "type", action, subject: "Document", allowed: false })));
    expect(trace.sql.map(item => item.sql)).toEqual(["BEGIN", "ROLLBACK", "BEGIN", "ROLLBACK"]);
    expect(resultValue(await service.list("Document", actor))).toEqual([]);
    expect((await db.query("SELECT id, title FROM documents ORDER BY id")).rows)
      .toEqual([{ id: "allowed", title: "Allowed" }, { id: "blocked", title: "Blocked" }]);
    expect(trace.sql.slice(4).map(item => item.sql))
      .toEqual([expect.stringMatching(/^SELECT.*FROM "documents".*WHERE/s)]);
  });

  it("authorizes deletes in SQL independently of read permission", async () => {
    await using fixture = await setup(({ can }) => {
      can("delete", "Document", { tenant: "a" });
    });
    const { db, service, actor, trace } = fixture;
    await db.query("INSERT INTO documents (id) VALUES ('deletable')");
    await expect(service.delete("Document", { id: "blocked" }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "delete_entity" } });
    expect(resultValue(await service.delete("Document", { id: "deletable" }, actor))).toBeUndefined();
    expect((await db.query("SELECT id FROM documents WHERE id = 'deletable'")).rows)
      .toHaveLength(0);
    expect((await db.query("SELECT id FROM documents WHERE id = 'blocked'")).rows)
      .toHaveLength(1);
    expect(trace.authorization.filter(item => item.stage === "object" && item.action === "delete"))
      .toMatchObject([
        { subject: "Document", allowed: false, call: { attributes: { id: "blocked", tenant: "b" } } },
        { subject: "Document", allowed: true, call: { attributes: { id: "deletable", tenant: "a" } } },
      ]);
    expect(trace.sql.filter(item => item.sql.startsWith("DELETE"))).toHaveLength(1);
  });

  it("checks current and proposed state in SQL for ABAC", async () => {
    await using fixture = await setup(({ can }) => {
      can("read", "Document");
      can("update", "Document", { tenant: "a" });
    }, "abac");
    await expect(fixture.service.save("Document", { action: "update", key: { id: "allowed" }, data: { tenant: "b" } }, fixture.actor))
      .resolves.toMatchObject({ ok: false, error: { code: "save_entity" } });
    expect(fixture.trace.authorization.map(item => [item.stage, item.action])).toEqual([
      ["type", "update"],
      ["sql-filter", "update"],
      ["sql-filter", "update"],
      ["sql-filter", "update"],
    ]);
    const update = fixture.trace.sql.find(item => /\bUPDATE "documents"/.test(item.sql));
    expect(update?.sql).toContain("WITH \"__proposed\" AS");
    expect((await fixture.db.query("SELECT tenant FROM documents WHERE id = 'allowed'")).rows)
      .toEqual([{ tenant: "a" }]);
  });

  async function setupNotes(field: string) {
    const fixture = await setup(({ can }) => {
      can("read", "Document");
      can("update", "Document", field);
    }, "rebac", `
      CREATE TABLE notes (
        id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
        document_id text REFERENCES documents(id), title text DEFAULT 'Default'
      );
      COMMENT ON TABLE documents IS '@embed(notes via notes_document_id_fkey as notes)';
      INSERT INTO notes VALUES ('existing', 'allowed', 'Original');
    `);
    const foreignKey = fixture.entitySchema.getEntityTypeOrThrow("Document").metadata.embeddings![0].foreignKeys[0];
    return {
      ...fixture,
      save: (...operations: EmbeddedEntitySaveInstruction[]) => fixture.service.save("Document", {
        action: "update",
        key: { id: "allowed" },
        children: [{ field: "notes", foreignKey, operations }],
      }, fixture.actor),
    };
  }

  async function setup(
    rules: (builder: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => void,
    scenario: ScenarioId = "rebac",
    extraSql = "",
  ) {
    const db = await openTestDatabase();
    try {
      await db.exec(DEFAULT_READONLY_SCHEMA_SQL);
      await db.exec(`
        CREATE TYPE document_state AS ENUM ('draft', 'published');
        CREATE TABLE documents (
          id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
          tenant text DEFAULT 'a', title text DEFAULT 'Untitled',
          state document_state DEFAULT 'draft', payload jsonb DEFAULT '{}'::jsonb
        );
        CREATE TABLE document_grants (
          document_id text REFERENCES documents(id) ON DELETE CASCADE, user_id text,
          PRIMARY KEY (document_id, user_id)
        );
        CREATE TABLE grant_tags (
          document_id text, user_id text, tag text,
          PRIMARY KEY (document_id, user_id, tag),
          FOREIGN KEY (document_id, user_id) REFERENCES document_grants(document_id, user_id) ON DELETE CASCADE
        );
        INSERT INTO documents (id, tenant, title) VALUES
          ('allowed', 'a', 'Allowed'), ('blocked', 'b', 'Blocked');
        INSERT INTO document_grants VALUES ('allowed', 'alice'), ('blocked', 'alice');
        INSERT INTO grant_tags VALUES ('allowed', 'alice', 'edit');
      `);
      await db.exec(extraSql);
      const entitySchemaService = createEntitySchemaService(db);
      const entitySchema = await entitySchemaService.load();
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const builder = new AbilityBuilder(createMongoAbility);
      rules(builder);
      const service = new EntityService(db.withTrace(trace), entitySchemaService);
      const actor = new EntityAuthorizationService(
        { id: "alice", name: "Alice", role: "admin", tenantId: "a" },
        scenario,
        trace,
        () => builder.build(),
      );
      return {
        db,
        entitySchema,
        service,
        actor,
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

  async function setupEmbeddedDraft(
    rules: (builder: AbilityBuilder<ReturnType<typeof createMongoAbility>>) => void,
  ) {
    const fixture = await setup((builder) => {
      rules(builder);
      builder.cannot("manage", "Note");
      builder.cannot("manage", "NoteTag");
    }, "rebac", `
      CREATE TABLE notes (
        id text PRIMARY KEY, document_id text REFERENCES documents(id) ON DELETE CASCADE,
        title text, private text DEFAULT 'default'
      );
      CREATE TABLE note_tags (
        id text PRIMARY KEY, note_id text REFERENCES notes(id) ON DELETE CASCADE,
        label text, private text DEFAULT 'default'
      );
      COMMENT ON TABLE documents IS '@embed(notes via notes_document_id_fkey as notes)';
      COMMENT ON TABLE notes IS '@embed(note_tags via note_tags_note_id_fkey as tags)';
      INSERT INTO notes VALUES ('existing', 'allowed', 'Old', 'original'), ('removed', 'allowed', 'Old', 'original');
      INSERT INTO note_tags VALUES ('tag', 'existing', 'Old', 'original');
    `);
    const { entitySchema, service, actor } = fixture;
    const noteKey = entitySchema.getEntityTypeOrThrow("Document").metadata.embeddings![0].foreignKeys[0];
    const tagKey = entitySchema.getEntityTypeOrThrow("Note").metadata.embeddings![0].foreignKeys[0];
    const draft = (fields: { create?: Row; update?: Row; nested?: Row }, data?: Row) => service.save("Document", {
      action: "update",
      key: { id: "allowed" },
      data,
      children: [{ field: "notes", foreignKey: noteKey, operations: [
        { action: "delete", key: { id: "removed" } },
        { action: "create", data: { id: "created", title: "New", ...fields.create } },
        {
          action: "update",
          key: { id: "existing" },
          data: { title: "Changed", ...fields.update },
          children: [{ field: "tags", foreignKey: tagKey, operations: [{
            action: "update",
            key: { id: "tag" },
            data: { label: "Changed", ...fields.nested },
          }] }],
        },
      ] }],
    }, actor);
    return { ...fixture, draft };
  }
});
