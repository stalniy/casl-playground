import { expect, test } from "@playwright/test";

test("stages memberships from a read-only parent, retains failed drafts, and saves from both sides", async ({ page }) => {
  let headers: Record<string, string> = {};
  page.on("request", (request) => {
    if (request.url().endsWith("/model") && request.method() === "GET") {
      const values = request.headers();
      headers = Object.fromEntries(["x-playground-session", "x-playground-scenario", "x-playground-identity"]
        .map(name => [name, values[name]]));
    }
  });
  await page.goto("/");
  const app = page.locator("casl-dynamic-app");
  await expect(app.locator(".dynamic-nav")).toContainText("Project");
  const source = `export function rulesFor(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can('read', 'all');
    can('manage', 'ProjectMembership');
    return build();
  }`;
  await page.evaluate(async ({ headers, source }) => {
    const response = await fetch("/api/casl-playground/ability", {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ source }),
    });
    if (!response.ok) throw new Error(await response.text());
  }, { headers, source });
  await page.reload();
  const atlas = app.locator("tbody tr").filter({ hasText: "Atlas API" });
  await atlas.getByRole("button", { name: "Edit Project", exact: true }).click();
  const dialog = app.getByRole("dialog");
  await expect(dialog.getByLabel("name", { exact: true })).toBeDisabled();
  await expect(dialog.locator("select[multiple]")).toHaveCount(0);
  await expect(dialog.getByRole("group", { name: "members", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Add ProjectMembership" }).click();
  const created = dialog.getByRole("group", { name: "New ProjectMembership", exact: true });
  await expect(created.getByLabel("projectId → Project (enclosing parent)")).toHaveValue("[\"atlas\"]");
  await expect(created.getByLabel("projectId → Project (enclosing parent)")).toBeDisabled();
  await created.getByLabel("userId → User").selectOption("[\"maya\"]");
  await created.getByLabel("role", { exact: true }).selectOption("viewer");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await atlas.getByRole("button", { name: "Edit Project", exact: true }).click();
  await expect(dialog.getByRole("group", { name: "New ProjectMembership", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add ProjectMembership" }).click();
  await created.getByLabel("userId → User").selectOption("[\"alice\"]");
  await created.getByLabel("role", { exact: true }).selectOption("viewer");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("duplicate key");
  await expect(created.getByLabel("role", { exact: true })).toHaveValue("viewer");
  await created.getByLabel("userId → User").selectOption("[\"maya\"]");
  const saved = page.waitForRequest(request => request.url().endsWith("/entities/projects/save"));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).postDataJSON()).not.toHaveProperty("data");
  await expect(dialog).not.toBeVisible();
  await app.locator(".dynamic-nav").getByRole("button", { name: /^User / }).click();
  await app.locator("tbody tr").filter({ hasText: "Maya Patel" })
    .getByRole("button", { name: "Edit User", exact: true }).click();
  const memberships = dialog.getByRole("group", { name: "memberships", exact: true });
  await expect(memberships.getByLabel("projectId → Project").first()).toBeDisabled();
  const membership = memberships.locator(".embedded-record").filter({ has: page.locator("option[selected]").filter({ hasText: "Atlas API" }) });
  await membership.getByLabel("role", { exact: true }).selectOption("projectAdmin");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await app.locator(".dynamic-nav").getByRole("button", { name: /^Project / }).first().click();
  await atlas.getByRole("button", { name: "Edit Project", exact: true }).click();
  await expect.poll(() => dialog.locator(".embedded-record select").filter({ has: page.locator("option[selected][value=projectAdmin]") }).count()).toBe(2);
  await dialog.locator(".embedded-record").last().getByRole("button", { name: "Remove ProjectMembership" }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await atlas.getByRole("button", { name: "Edit Project", exact: true }).click();
  await expect(dialog.locator(".embedded-record")).toHaveCount(1);
});

test("renders recursive declarations, separate incoming references, and cycle boundaries", async ({ page }) => {
  let headers: Record<string, string> = {};
  page.on("request", (request) => {
    if (request.url().endsWith("/model") && request.method() === "GET") {
      const values = request.headers();
      headers = Object.fromEntries(["x-playground-session", "x-playground-scenario", "x-playground-identity"]
        .map(name => [name, values[name]]));
    }
  });
  await page.goto("/");
  const app = page.locator("casl-dynamic-app");
  await expect(app.locator(".dynamic-nav")).toContainText("Project");
  await page.evaluate(async (headers) => {
    const request = async (path: string, method: string, data?: unknown) => {
      const response = await fetch(`/api/casl-playground${path}`, {
        method,
        headers: { ...headers, "content-type": "application/json" },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    };
    await request("/ability", "PUT", { source: `export function rulesFor(user) {
      const { can, build } = new AbilityBuilder(createMongoAbility);
      can('manage', 'all'); return build();
    }` });
    const model = await request("/model", "GET");
    await request("/model", "PUT", {
      sql: `${model.sql}
        CREATE TABLE notes (code text primary key, source text references projects(id), target text references projects(id));
        CREATE TABLE audit_entries (code text primary key, "projectId" text, "userId" text,
          previous text references audit_entries(code),
          foreign key ("projectId", "userId") references project_memberships("projectId", "userId"));
        ALTER TABLE project_memberships ADD audit text references audit_entries(code);
        COMMENT ON TABLE projects IS '@embed(project_memberships as members, notes as notes)';
        COMMENT ON TABLE project_memberships IS '@embed(audit_entries as history)';
        COMMENT ON TABLE audit_entries IS '@embed(project_memberships as memberships, audit_entries as recursive)';`,
      seeds: { ...JSON.parse(model.seeds), audit_entries: [{ code: "entry", projectId: "atlas", userId: "alice" }], notes: [{ code: "note", source: "atlas", target: "atlas" }] },
    });
  }, headers);
  await page.reload();
  await app.locator(".dynamic-nav").getByRole("button", { name: /^Project / }).click();
  await app.locator("tbody tr").filter({ hasText: "Atlas API" })
    .getByRole("button", { name: "Edit Project", exact: true }).click();
  const dialog = app.getByRole("dialog");
  await expect(dialog.getByRole("group", { name: "notes (source)", exact: true })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "notes (target)", exact: true })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "history", exact: true })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "recursive", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("group", { name: "memberships", exact: true })).toHaveCount(0);
  const audit = dialog.getByRole("group", { name: "AuditEntry fields", exact: true });
  await expect(audit.getByLabel("projectId, userId → ProjectMembership")).toBeDisabled();
  await expect(audit.getByLabel("previous → AuditEntry")).toBeEnabled();
  await dialog.getByRole("button", { name: "Add AuditEntry", exact: true }).click();
  const nested = dialog.getByRole("group", { name: "New AuditEntry", exact: true });
  await expect(nested.getByLabel("projectId, userId → ProjectMembership")).toHaveValue("[\"atlas\",\"alice\"]");
  await expect(nested.getByLabel("projectId, userId → ProjectMembership")).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("preserves restricted references and makes children without mutation grants read-only", async ({ page }) => {
  let headers: Record<string, string> = {};
  page.on("request", (request) => {
    if (request.url().endsWith("/model") && request.method() === "GET") {
      const values = request.headers();
      headers = Object.fromEntries(["x-playground-session", "x-playground-scenario", "x-playground-identity"]
        .map(name => [name, values[name]]));
    }
  });
  await page.goto("/");
  const app = page.locator("casl-dynamic-app");
  await expect(app.locator(".dynamic-nav")).toContainText("Project");
  await page.evaluate(async (headers) => {
    const response = await fetch("/api/casl-playground/ability", {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ source: `export function rulesFor(user) {
        const { can, build } = new AbilityBuilder(createMongoAbility);
        can('read', 'Project'); can('read', 'ProjectMembership');
        can('update', 'ProjectMembership', { userId: 'alice' });
        can('read', 'User', { id: 'maya' });
        return build();
      }` }),
    });
    if (!response.ok) throw new Error(await response.text());
  }, headers);
  await page.reload();
  const dialog = app.getByRole("dialog");
  await app.locator("tbody tr").filter({ hasText: "Beacon Dashboard" })
    .getByRole("button", { name: "Edit Project", exact: true }).click();
  await expect(dialog.getByLabel("role", { exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Remove ProjectMembership" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Add ProjectMembership" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await app.locator("tbody tr").filter({ hasText: "Atlas API" })
    .getByRole("button", { name: "Edit Project", exact: true }).click();
  await expect(dialog.getByLabel("userId → User")).toHaveValue("__preserve");
  await dialog.getByLabel("role", { exact: true }).focus();
  await page.keyboard.press("v");
  await expect(dialog.getByLabel("role", { exact: true })).toHaveValue("viewer");
  const saved = page.waitForRequest(request => request.url().endsWith("/entities/projects/save"));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const body = (await saved).postDataJSON();
  expect(body).not.toHaveProperty("data");
  expect(body.children[0].operations[0].data).toEqual({ role: "viewer" });
  await expect(dialog).not.toBeVisible();
});
