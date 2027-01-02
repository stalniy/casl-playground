import { createMongoAbility } from "@casl/ability";
import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import type { EntityTypeMetadata, ForeignKey, Row } from "../../src/app/domain.ts";
import { DynamicApp, type DynamicView } from "../../src/ui/pm-app/dynamic-app.ts";
import { indexAggregateRecords, loadTabRecords } from "../../src/ui/pm-app/references.ts";

function entity(name: string, table: string, fields: string[], key = ["id"]): EntityTypeMetadata {
  return {
    name,
    table,
    key,
    foreignKeys: [],
    columns: fields.map(name => ({
      name,
      type: { kind: "text" },
      notNull: false,
      primaryKey: key.includes(name) ? 1 : 0,
      defaultValue: null,
    })),
  };
}

function reference(
  id: number,
  columns: string[],
  target: string,
  targetColumns = ["id"],
): ForeignKey {
  return { id, name: `${columns.join("_")}_fkey`, columns, target, targetSchema: "public", targetColumns, unique: false };
}

describe(DynamicApp.name, () => {
  it("uses row field permissions for table visibility and read-only form controls", async () => {
    using fixture = setup();
    const app = fixture.screen.container.querySelector<DynamicApp>("casl-dynamic-app")!;
    const view = app.view!;
    const project = view.rootEntityTypes[0];
    project.columns.push({ ...project.columns[1], name: "secret" });
    project.columns.push({ ...project.columns[1], name: "summary" });
    const row = {
      id: "atlas",
      name: "Atlas API",
      tenantId: "hidden tenant",
      secret: "hidden secret",
      summary: "Current summary",
      $permissions: {
        read: {
          allowed: true,
          defaultFieldAllowed: false,
          fields: { id: true, name: true, summary: true },
        },
        update: { allowed: true, defaultFieldAllowed: false, fields: { id: true, summary: true } },
        delete: false,
      },
    };
    app.view = { ...view, records: { [project.table]: [row, {
      ...row,
      id: "beacon",
      name: "Hidden name",
      $permissions: {
        ...row.$permissions,
        read: { ...row.$permissions.read, fields: { id: true, name: false } },
      },
    }] } };
    await app.updateComplete;
    const root = app.shadowRoot!.querySelector("casl-records-table")!.shadowRoot!;
    expect(Array.from(root.querySelectorAll("th"), item => item.textContent))
      .toEqual(["id", "name", "summary", "Actions"]);
    expect(root.querySelector("tbody")?.textContent).toContain("Atlas API");
    expect(root.querySelector("tbody")?.textContent).not.toContain("Hidden name");
    expect(root.querySelector("tbody")?.textContent).toContain("Restricted");
    root.querySelector<HTMLButtonElement>("[aria-label='Edit Project']")!.click();
    const dialog = fixture.screen.getByRole("dialog");
    const name = dialog.getByRole("textbox", { name: "name", exact: true });
    await expect.element(name).toHaveValue("Atlas API");
    await expect.element(name).toBeDisabled();
    await expect.element(name).toHaveAttribute("title", "Read-only: Update permission denied.");
    await expect.element(dialog.getByRole("textbox", { name: "secret" })).not.toBeInTheDocument();
    await dialog.getByRole("textbox", { name: "summary" }).fill("New summary");
    await dialog.getByRole("button", { name: "Save" }).click();
    expect(JSON.parse(fixture.request.mock.calls[0][0].body!).data).toEqual({ summary: "New summary" });
  });

  it("disables root actions when its primary key is restricted", async () => {
    using fixture = setup();
    const app = fixture.screen.container.querySelector<DynamicApp>("casl-dynamic-app")!;
    const view = app.view!;
    const $permissions = {
      read: { allowed: true, defaultFieldAllowed: true, fields: { id: false } },
      update: { allowed: true, defaultFieldAllowed: true, fields: {} },
      delete: true,
    };
    const records = indexAggregateRecords(view, { projects: [
      { name: "Atlas", $permissions },
      { name: "Beacon", $permissions },
    ] });
    app.view = { ...view, records };
    await app.updateComplete;
    expect(records.projects).toHaveLength(2);
    for (const name of ["Atlas", "Beacon"]) {
      const row = fixture.screen.getByRole("row", { name: new RegExp(name) });
      await expect.element(row.getByRole("button", { name: "Edit Project" })).toBeDisabled();
      await expect.element(row.getByRole("button", { name: "Delete Project" })).toBeDisabled();
      await expect.element(row.getByRole("button", { name: "Inspect Project" })).toBeEnabled();
    }
  });

  it("uses create field permissions for a new record", async () => {
    using fixture = setup();
    const app = fixture.screen.container.querySelector<DynamicApp>("casl-dynamic-app")!;
    const view = app.view!;
    app.view = { ...view, ability: createMongoAbility([
      { action: "read", subject: "Project" },
      { action: "create", subject: "Project", fields: ["name"] },
    ]) };
    await fixture.screen.getByRole("button", { name: "New Project" }).click();
    const dialog = fixture.screen.getByRole("dialog");
    await expect.element(dialog.getByRole("textbox", { name: "name" })).toBeVisible();
    await expect.element(dialog.getByRole("textbox", { name: "id" })).not.toBeInTheDocument();
    await expect.element(dialog.getByRole("button", { name: "Add member" })).toBeDisabled();
  });

  it("requires a user-supplied id when the column has no default", async () => {
    using fixture = setup();
    const app = fixture.screen.container.querySelector<DynamicApp>("casl-dynamic-app")!;
    const project = app.view!.rootEntityTypes[0];
    project.columns[0].notNull = true;

    await fixture.screen.getByRole("button", { name: "New Project" }).click();
    const dialog = fixture.screen.getByRole("dialog");
    const id = dialog.getByRole("textbox", { name: "id", exact: true });
    const save = dialog.getByRole("button", { name: "Save" });
    await expect.element(id).toHaveAttribute("required");
    await save.click();
    expect(fixture.request).not.toHaveBeenCalled();
    await id.fill("custom");
    await save.click();
    expect(JSON.parse(fixture.request.mock.calls[0][0].body!).data).toMatchObject({ id: "custom" });
  });

  it("omits a primary key with a database default even when it is not named id", async () => {
    using fixture = setup();
    const app = fixture.screen.container.querySelector<DynamicApp>("casl-dynamic-app")!;
    const project = app.view!.rootEntityTypes[0];
    project.key = ["number"];
    project.columns[0] = {
      name: "number",
      type: { kind: "integer", bits: 32 },
      primaryKey: 1,
      notNull: true,
      defaultValue: "nextval('project_number_seq'::regclass)",
    };

    await fixture.screen.getByRole("button", { name: "New Project" }).click();
    const dialog = fixture.screen.getByRole("dialog");
    await expect.element(dialog.getByRole("textbox", { name: "number" })).not.toBeInTheDocument();
    await dialog.getByRole("textbox", { name: "name", exact: true }).fill("Generated key");
    await dialog.getByRole("button", { name: "Save" }).click();
    expect(JSON.parse(fixture.request.mock.calls[0][0].body!).data).toEqual({ name: "Generated key" });
  });

  it.each<{
    fields: Record<string, boolean>;
    disabled: { collection: boolean; role: boolean; nested: boolean };
  }>([
    { fields: { members: true }, disabled: { collection: false, role: true, nested: true } },
    { fields: { "members.role": true }, disabled: { collection: true, role: false, nested: true } },
    { fields: { "members": true, "members.role": true, "members.history": true }, disabled: { collection: false, role: false, nested: false } },
    { fields: { "members": false, "members.role": true, "members.history": true }, disabled: { collection: true, role: false, nested: false } },
  ])("uses row collection permissions for Add and Remove independently of field edits ($fields)", async ({ fields, disabled }) => {
    using fixture = setup(membershipDetails());
    const app = fixture.screen.container.querySelector<DynamicApp>("casl-dynamic-app")!;
    const view = app.view!;
    const project = { ...view.records.projects[0], $permissions: {
      read: { allowed: true, defaultFieldAllowed: true, fields: {} },
      update: { allowed: true, defaultFieldAllowed: false, fields },
      delete: false,
    } };
    app.view = { ...view, records: { ...view.records, projects: [project] } };
    await fixture.screen.getByRole("button", { name: "Edit Project" }).click();
    const dialog = fixture.screen.getByRole("dialog");
    const membership = dialog.getByRole("group", { name: "ProjectMembership fields", exact: true });
    const add = dialog.getByRole("button", { name: "Add member", exact: true });
    const remove = membership.getByRole("button", { name: "Remove", exact: true });
    const roleField = membership.getByRole("combobox", { name: "role", exact: true });
    const details = membership.getByRole("button", { name: "Details", exact: true });
    expect((add.element() as HTMLButtonElement).disabled).toBe(disabled.collection);
    expect((remove.element() as HTMLButtonElement).disabled).toBe(disabled.collection);
    await details.click();
    expect((roleField.element() as HTMLSelectElement).disabled).toBe(disabled.role);
    const addHistory = dialog.getByRole("button", { name: "Add AuditEntry", exact: true });
    const removeHistory = dialog.getByRole("group", { name: "AuditEntry fields", exact: true })
      .getByRole("button", { name: "Remove", exact: true });
    expect((addHistory.element() as HTMLButtonElement).disabled).toBe(disabled.nested);
    expect((removeHistory.element() as HTMLButtonElement).disabled).toBe(disabled.nested);
  });

  it("locks embedded records when their relationship key is restricted", async () => {
    using fixture = setup(membershipDetails());
    const app = fixture.screen.container.querySelector<DynamicApp>("casl-dynamic-app")!;
    const view = app.view!;
    const project = view.records.projects[0];
    app.view = { ...view, records: { ...view.records, projects: [{ ...project, members: [{
      userId: "alice",
      tenantId: "tenant-1",
      audit: null,
    }], $permissions: {
      read: { allowed: true, defaultFieldAllowed: true, fields: { "members.projectId": false } },
      update: { allowed: true, defaultFieldAllowed: true, fields: {} },
      delete: true,
    } }] } };
    await fixture.screen.getByRole("button", { name: "Edit Project" }).click();
    const dialog = fixture.screen.getByRole("dialog");
    await expect.element(dialog.getByRole("textbox", { name: "name" })).toBeEnabled();
    await expect.element(dialog.getByRole("button", { name: "Add member" })).toBeDisabled();
    const member = dialog.getByRole("group", { name: "ProjectMembership fields" });
    await expect.element(member.getByRole("button", { name: "Remove" })).toBeDisabled();
    const userId = member.getByRole("textbox", { name: "userId" });
    await expect.element(userId).toBeDisabled();
    await expect.element(userId).toHaveAttribute("title", "Read-only: Relationship key is restricted.");
    await dialog.getByRole("textbox", { name: "name" }).fill("Changed");
    await dialog.getByRole("button", { name: "Save" }).click();
    expect(JSON.parse(fixture.request.mock.calls[0][0].body!)).toEqual({
      action: "update",
      key: { id: "atlas" },
      data: { name: "Changed" },
      children: [],
    });
  });

  it("uses column filters for composite references and matches complete keys", async () => {
    const source = entity("Source", "sources", ["id", "tenant", "code", "owner"]);
    const target = entity("Target", "targets", ["tenant", "code"], ["tenant", "code"]);
    const user = entity("User", "users", ["id", "email"]);
    const unrelated = entity("Other", "others", ["id"]);
    source.foreignKeys = [
      reference(1, ["tenant", "code"], "targets", ["tenant", "code"]),
      reference(2, ["owner"], "users", ["email"]),
    ];
    const entities = [source, target, user, unrelated];
    const list = vi.fn<(type: EntityTypeMetadata, filters?: URLSearchParams) => Promise<Row[]>>();
    list.mockImplementation(async (type) => {
      switch (type.table) {
        case "sources": return [
          { id: "1", tenant: "a", code: "one", owner: "alice@example.com" },
          { id: "2", tenant: "b", code: "two", owner: "alice@example.com" },
          { id: "3", tenant: null, code: null, owner: "missing@example.com" },
        ];
        case "targets": return [
          { tenant: "a", code: "one" },
          { tenant: "a", code: "two" },
        ];
        case "users": return [{ id: "alice", email: "alice@example.com" }];
        default: throw new Error("Unexpected entity request");
      }
    });
    const records = await loadTabRecords({ entities, rootEntityTypes: entities }, source, list);
    expect(list.mock.calls.map(([type, filters]) => [type.table, filters?.toString()])).toEqual([
      ["sources", undefined],
      ["targets", "filters.tenant=a%2Cb&filters.code=one%2Ctwo"],
      ["users", "filters.email=alice%40example.com%2Cmissing%40example.com"],
    ]);
    expect(records.targets).toEqual([{ tenant: "a", code: "one" }]);
    expect(records.users).toEqual([{ id: "alice", email: "alice@example.com" }]);
    expect(records.others).toEqual([]);
  });

  it("renders incoming references and recursive sections with cycle and parent boundaries", async () => {
    using setupResult = setup();
    const { screen, request } = setupResult;
    await expect.element(screen.getByRole("navigation", { name: "Entities" }).getByRole("button", { name: /ProjectMembership/ })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Edit Project", exact: true }).click();
    const dialog = screen.getByRole("dialog");
    await expect.element(dialog.getByRole("textbox", { name: "tenantId" })).not.toBeInTheDocument();
    const sourceNotes = dialog.getByRole("group", { name: "sourceNotes", exact: true });
    const targetNotes = dialog.getByRole("group", { name: "targetNotes", exact: true });
    await expect.element(sourceNotes.getByRole("group", { name: "Note fields", exact: true })).toBeVisible();
    await expect.element(sourceNotes.getByRole("combobox", { name: "source → Project" })).not.toBeInTheDocument();
    await expect.element(sourceNotes.getByRole("combobox", { name: "target → Project" })).toBeVisible();
    await expect.element(targetNotes.getByText("No records yet.")).toBeVisible();
    await targetNotes.getByRole("button", { name: "Add Note", exact: true }).click();
    await expect.element(targetNotes.getByRole("combobox", { name: "target → Project" })).not.toBeInTheDocument();
    await expect.element(targetNotes.getByRole("combobox", { name: "source → Project" })).toBeVisible();
    const membership = dialog.getByRole("group", { name: "ProjectMembership fields", exact: true });
    const details = membership.getByRole("button", { name: "Details", exact: true });
    await expect.element(details).toHaveAttribute("aria-expanded", "false");
    await details.click();
    await expect.element(dialog.getByRole("group", { name: "history", exact: true })).toBeVisible();
    await expect.element(dialog.getByRole("group", { name: "recursive", exact: true }))
      .not.toBeInTheDocument();
    await expect.element(dialog.getByRole("group", { name: "memberships", exact: true }))
      .not.toBeInTheDocument();
    const existing = dialog.getByRole("group", { name: "AuditEntry fields", exact: true });
    await expect.element(existing.getByRole("combobox", { name: /projectId, userId → ProjectMembership/ }))
      .not.toBeInTheDocument();
    await expect.element(existing.getByRole("combobox", { name: "previous → AuditEntry" }))
      .toBeEnabled();
    await dialog.getByRole("button", { name: "Add AuditEntry", exact: true }).click();
    const added = dialog.getByRole("group", { name: "New AuditEntry", exact: true });
    const parent = added.getByRole("combobox", { name: /projectId, userId → ProjectMembership/ });
    await expect.element(parent).not.toBeInTheDocument();
    await expect.element(added.getByRole("group", { name: "recursive", exact: true }))
      .not.toBeInTheDocument();
    const dialogElement = dialog.element();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect.element(dialogElement).not.toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("omits identity and enclosing parent fields in new record forms and drafts", async () => {
    using fixture = setup();
    const { screen, request } = fixture;
    await screen.getByRole("button", { name: "New Project", exact: true }).click();
    const dialog = screen.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "name", exact: true }).fill("New project");
    await dialog.getByRole("button", { name: "Add member", exact: true }).click();
    const member = dialog.getByRole("group", { name: "New ProjectMembership", exact: true });
    await expect.element(member.getByRole("combobox", { name: "projectId → Project" }))
      .not.toBeInTheDocument();
    await expect.element(dialog.getByRole("textbox", { name: "tenantId" })).not.toBeInTheDocument();
    await member.getByRole("textbox", { name: "userId", exact: true }).fill("alice");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    expect(request).toHaveBeenCalledOnce();
    const draft = JSON.parse(request.mock.calls[0][0].body!);
    expect(draft.data).not.toHaveProperty("tenantId");
    expect(draft.children[0].operations[0].data).toMatchObject({ userId: "alice" });
    expect(draft.children[0].operations[0].data).not.toHaveProperty("projectId");
    expect(draft.children[0].operations[0].data).not.toHaveProperty("tenantId");
  });

  it("offers only reference choices that preserve a shared enclosing key column", async () => {
    using fixture = setup();
    const app = fixture.screen.container.querySelector<DynamicApp>("casl-dynamic-app")!;
    const view = app.view!;
    const note = view.entities.find(entity => entity.table === "notes")!;
    note.columns.push(...entity("Note", "notes", ["tenantId"]).columns);
    note.foreignKeys = [
      reference(1, ["source", "tenantId"], "projects", ["id", "tenantId"]),
      reference(2, ["target", "tenantId"], "projects", ["id", "tenantId"]),
    ];
    const atlas = { ...view.records.projects[0], sourceNotes: [{
      code: "note",
      source: "atlas",
      target: "beacon",
      tenantId: "tenant-1",
    }] };
    const projects = [
      atlas,
      { id: "beacon", name: "Beacon", tenantId: "tenant-1" },
      { id: "studio", name: "Studio", tenantId: "tenant-1" },
      { id: "orbit", name: "Orbit", tenantId: "tenant-2" },
    ];
    app.view = {
      ...view,
      records: { ...view.records, projects: [atlas] },
      listRecords: async entity => entity.table === "projects" ? projects : view.records[entity.table] ?? [],
    };
    await fixture.screen.getByRole("button", { name: "Edit Project", exact: true }).click();
    const dialog = fixture.screen.getByRole("dialog");
    const section = dialog.getByRole("group", { name: "sourceNotes", exact: true });
    const target = section.getByRole("combobox", { name: "target → Project", exact: true });
    await expect.element(target).toHaveValue(JSON.stringify(["beacon", "tenant-1"]));
    await expect.element(target.getByRole("option", { name: "Orbit" })).not.toBeInTheDocument();
    await target.selectOptions(JSON.stringify(["studio", "tenant-1"]));
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const draft = JSON.parse(fixture.request.mock.calls[0][0].body!);
    expect(draft.children).toEqual([{
      field: "sourceNotes",
      foreignKey: 1,
      operations: [{ action: "update", key: { code: "note" }, data: { target: "studio" }, children: [] }],
    }]);
  });

  it("reveals invalid details and preserves their edits when undoing removal", async () => {
    using fixture = setup(membershipDetails());
    const { screen, request } = fixture;
    await screen.getByRole("button", { name: "New Project", exact: true }).click();
    const dialog = screen.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add member", exact: true }).click();
    const member = dialog.getByRole("group", { name: "New ProjectMembership", exact: true });
    const details = member.getByRole("button", { name: "Details", exact: true });
    const audit = member.getByRole("combobox", { name: "audit → AuditEntry" }).element();
    await expect.poll(() => (audit.getRootNode() as ShadowRoot).activeElement).toBe(audit);
    await expect.element(member.getByRole("combobox", { name: "role", exact: true })).toBeVisible();
    await expect.element(member.getByRole("combobox", { name: "status", exact: true })).toBeVisible();
    await expect.element(details).toHaveAttribute("aria-expanded", "false");

    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const notes = member.getByRole("textbox", { name: "notes", exact: true });
    const notesInput = notes.element();
    await expect.poll(() => (notesInput.getRootNode() as ShadowRoot).activeElement)
      .toBe(notesInput);
    await notes.fill("Access review");
    await details.click();
    await member.getByRole("button", { name: "Remove", exact: true }).click();
    await dialog.getByRole("button", { name: "Undo", exact: true }).click();
    await details.click();
    await expect.element(notes).toHaveValue("Access review");
    await details.click();

    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    expect(request).toHaveBeenCalledOnce();
    const draft = JSON.parse(request.mock.calls[0][0].body!);
    expect(draft.children[0].operations[0].data).toMatchObject({ notes: "Access review" });
  });
});

function setup(extraMembershipFields: EntityTypeMetadata["columns"] = []) {
  const project = entity("Project", "projects", ["id", "name", "tenantId"]);
  project.bindings = [{ column: "tenantId", userField: "tenantId" }];
  project.embeddings = [
    { field: "members", entityTypeName: "ProjectMembership", table: "project_memberships", foreignKeys: [1] },
    { field: "sourceNotes", entityTypeName: "Note", table: "notes", foreignKeys: [1] },
    { field: "targetNotes", entityTypeName: "Note", table: "notes", foreignKeys: [2] },
  ];
  const membership = entity("ProjectMembership", "project_memberships", ["projectId", "userId", "audit", "tenantId"], ["projectId", "userId"]);
  membership.columns.push(...extraMembershipFields);
  membership.bindings = [{ column: "tenantId", userField: "tenantId" }];
  membership.foreignKeys = [
    reference(1, ["projectId"], "projects"),
    reference(2, ["audit"], "audit_entries", ["code"]),
  ];
  membership.embeddings = [{ field: "history", entityTypeName: "AuditEntry", table: "audit_entries", foreignKeys: [1] }];
  const note = entity("Note", "notes", ["code", "source", "target"], ["code"]);
  note.foreignKeys = [reference(1, ["source"], "projects"), reference(2, ["target"], "projects")];
  const audit = entity("AuditEntry", "audit_entries", ["code", "projectId", "userId", "previous"], ["code"]);
  audit.foreignKeys = [
    reference(1, ["projectId", "userId"], "project_memberships", ["projectId", "userId"]),
    reference(2, ["previous"], "audit_entries", ["code"]),
  ];
  audit.embeddings = [
    { field: "memberships", entityTypeName: "ProjectMembership", table: "project_memberships", foreignKeys: [2] },
    { field: "recursive", entityTypeName: "AuditEntry", table: "audit_entries", foreignKeys: [2] },
  ];
  const user = { id: "alice", name: "Alice", role: "projectAdmin", tenantId: "tenant-1" };
  const request = vi.fn<DynamicView["request"]>();
  const schema = { entities: [project, membership, note, audit], rootEntityTypes: [project] };
  const records = indexAggregateRecords(schema, {
    projects: [{
      id: "atlas",
      name: "Atlas API",
      tenantId: "tenant-1",
      members: [{
        projectId: "atlas",
        userId: "alice",
        tenantId: "tenant-1",
        audit: null,
        history: [{ code: "entry", projectId: "atlas", userId: "alice", previous: null }],
      }],
      sourceNotes: [{ code: "note", source: "atlas", target: "beacon" }],
      targetNotes: [],
    }],
  });
  const screen = render(html`<casl-dynamic-app .view=${{
    active: true,
    ...schema,
    records,
    selected: "projects",
    selectEntity: vi.fn(),
    loading: false,
    refreshing: false,
    scope: "test",
    listRecords: async entity => records[entity.table] ?? [],
    users: [user],
    user,
    ability: createMongoAbility([{ action: "manage", subject: "Project" }]),
    scenario: "abac",
    busy: false,
    selectIdentity: vi.fn(),
    request,
  } satisfies DynamicView}></casl-dynamic-app>`);
  return {
    screen,
    request,
    [Symbol.dispose]() {
      screen.unmount();
    },
  };
}

function membershipDetails() {
  const { columns } = entity("ProjectMembership", "project_memberships", ["notes", "role", "status"]);
  columns[0].notNull = true;
  columns[1].type = { kind: "enum", values: ["viewer", "projectAdmin"] };
  columns[2].type = { kind: "enum", values: ["active", "inactive"] };
  return columns;
}
