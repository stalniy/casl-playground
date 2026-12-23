import { createMongoAbility } from "@casl/ability";
import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import type { EntityType, ForeignKey } from "../../src/app/domain";
import { DynamicApp, type DynamicView } from "../../src/components/pm-app/dynamic-app";
import { indexAggregateRecords } from "../../src/components/pm-app/references";

function entity(name: string, table: string, fields: string[], key = ["id"]): EntityType {
  return {
    name,
    table,
    key,
    foreignKeys: [],
    columns: fields.map(name => ({
      name,
      type: "text",
      notNull: false,
      primaryKey: key.includes(name) ? 1 : 0,
      defaultValue: null,
      enumValues: null,
    })),
  };
}

function reference(
  id: number,
  columns: string[],
  target: string,
  targetColumns = ["id"],
): ForeignKey {
  return { id, columns, target, targetColumns, unique: false };
}

function setup() {
  const project = entity("Project", "projects", ["id", "name"]);
  project.embeddings = [
    { field: "members", entityTypeName: "ProjectMembership", table: "project_memberships", foreignKeys: [1] },
    { field: "notes", entityTypeName: "Note", table: "notes", foreignKeys: [1, 2] },
  ];
  const membership = entity("ProjectMembership", "project_memberships", ["projectId", "userId", "audit"], ["projectId", "userId"]);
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
      members: [{
        projectId: "atlas",
        userId: "alice",
        audit: null,
        history: [{ code: "entry", projectId: "atlas", userId: "alice", previous: null }],
      }],
      notes: [{ code: "note", source: "atlas", target: "atlas" }],
    }],
  });
  const screen = render(html`<casl-dynamic-app .view=${{
    active: true,
    ...schema,
    records,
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
    [Symbol.dispose]() { screen.unmount(); },
  };
}

describe(DynamicApp.name, () => {
  it("renders incoming references and recursive sections with cycle and parent boundaries", async () => {
    using setupResult = setup();
    const { screen, request } = setupResult;
    await expect.element(screen.getByRole("navigation", { name: "Entities" }).getByRole("button", { name: /ProjectMembership/ })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Edit Project", exact: true }).click();
    const dialog = screen.getByRole("dialog");
    await expect.element(dialog.getByRole("group", { name: "notes (source)", exact: true }))
      .toBeVisible();
    await expect.element(dialog.getByRole("group", { name: "notes (target)", exact: true }))
      .toBeVisible();
    await expect.element(dialog.getByRole("group", { name: "history", exact: true })).toBeVisible();
    await expect.element(dialog.getByRole("group", { name: "recursive", exact: true }))
      .not.toBeInTheDocument();
    await expect.element(dialog.getByRole("group", { name: "memberships", exact: true }))
      .not.toBeInTheDocument();
    const existing = dialog.getByRole("group", { name: "AuditEntry fields", exact: true });
    await expect.element(existing.getByRole("combobox", { name: /projectId, userId → ProjectMembership/ }))
      .toBeDisabled();
    await expect.element(existing.getByRole("combobox", { name: "previous → AuditEntry" }))
      .toBeEnabled();
    await dialog.getByRole("button", { name: "Add AuditEntry", exact: true }).click();
    const added = dialog.getByRole("group", { name: "New AuditEntry", exact: true });
    const parent = added.getByRole("combobox", { name: /projectId, userId → ProjectMembership/ });
    await expect.element(parent).toHaveValue("[\"atlas\",\"alice\"]");
    await expect.element(parent).toBeDisabled();
    await expect.element(added.getByRole("group", { name: "recursive", exact: true }))
      .not.toBeInTheDocument();
    const dialogElement = dialog.element();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect.element(dialogElement).not.toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });
});
