import { test, expect } from "@playwright/test";

test("users definition is protected inside the SQL editor", async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as typeof globalThis & { MonacoEnvironment: { globalAPI: boolean } })
      .MonacoEnvironment = { globalAPI: true };
  });
  await page.goto("/");
  await expect(page.locator("casl-dynamic-app .dynamic-nav")).toContainText("Project");
  await page.getByRole("button", { name: "Schema & Seeds" }).click();
  const editor = page.locator("casl-schema-editor[language=sql]");
  await expect(editor.locator(".monaco-editor")).toBeVisible();
  const result = await page.evaluate(() => {
    const monaco = (globalThis as typeof globalThis & { monaco: typeof import("monaco-editor") }).monaco;
    const model = monaco.editor.getModels().find(item => item.uri.path.endsWith(".sql"))!;
    const before = model.getValue();
    model.applyEdits([{ range: new monaco.Range(1, 1, 2, 1), text: "changed\n" }]);
    const protectedValue = model.getValue();
    const lastLine = model.getLineCount();
    model.applyEdits([{ range: new monaco.Range(lastLine, 1, lastLine, 1), text: "-- editable\n" }]);
    return { before, protectedValue, after: model.getValue() };
  });
  expect(result.protectedValue).toBe(result.before);
  expect(result.after).toContain("-- editable");
  const editableValue = () => editor.evaluate(element =>
    (element as HTMLElement & { value: string }).value);
  await expect.poll(editableValue)
    .toContain("-- editable");
  await expect.poll(editableValue)
    .not.toContain("CREATE TABLE users");
});

test("the first line after users is editable and rejected edits preserve the cursor", async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as typeof globalThis & { MonacoEnvironment: { globalAPI: boolean } })
      .MonacoEnvironment = { globalAPI: true };
  });
  await page.goto("/");
  await expect(page.locator("casl-dynamic-app .dynamic-nav")).toContainText("Project");
  await page.getByRole("button", { name: "Schema & Seeds" }).click();
  const component = page.locator("casl-schema-editor[language=sql]");
  await expect(component.locator(".monaco-editor")).toBeVisible();
  await expect.poll(() => component.evaluate(element =>
    (element as HTMLElement & { value: string }).value)).toContain("CREATE TABLE workspaces");
  const firstEdit = await page.evaluate(() => {
    const monaco = (globalThis as typeof globalThis & { monaco: typeof import("monaco-editor") }).monaco;
    const editor = monaco.editor.getEditors().find(item => item.getModel()?.uri.path.endsWith(".sql"))!;
    const lineNumber = editor.getModel()!.getLinesContent()
      .findIndex(line => line.startsWith("CREATE TABLE workspaces")) + 1;
    editor.setPosition({ lineNumber, column: 1 });
    editor.focus();
    editor.trigger("test", "type", { text: "-- first editable line" });
    return { position: editor.getPosition(), value: editor.getModel()!.getValue() };
  });
  expect(firstEdit.value).toContain("-- first editable line");
  await expect.poll(() => component.evaluate(element =>
    (element as HTMLElement & { value: string }).value)).toContain("-- first editable line");
  await page.evaluate(() => {
    const monaco = (globalThis as typeof globalThis & { monaco: typeof import("monaco-editor") }).monaco;
    const editor = monaco.editor.getEditors().find(item => item.getModel()?.uri.path.endsWith(".sql"))!;
    editor.setPosition({ lineNumber: 2, column: 4 });
    editor.focus();
    editor.trigger("test", "type", { text: "x" });
  });
  const position = await page.evaluate(() => {
    const monaco = (globalThis as typeof globalThis & { monaco: typeof import("monaco-editor") }).monaco;
    return monaco.editor.getEditors().find(item => item.getModel()?.uri.path.endsWith(".sql"))!
      .getPosition();
  });
  expect(position).toMatchObject({ lineNumber: 2, column: 4 });
});

test("generated entities, identity protection, and schema activation", async ({ page }) => {
  await page.goto("/");
  const app = page.locator("casl-playground");
  await expect(app.locator("casl-dynamic-app .dynamic-nav")).toContainText("Project");
  await expect(app.locator("casl-dynamic-app .dynamic-nav")).toContainText("WorkspaceMembership");
  await expect(app.locator("casl-dynamic-app .dynamic-table")).toContainText("Atlas API");
  await app.getByRole("button", { name: "Schema & Seeds" }).click();
  await expect(app.locator("casl-schema-seeds")).toContainText("Built-in User table");
  await app.locator("casl-dynamic-app .dynamic-nav").getByRole("button", { name: /User/ }).first().click();
  const alice = app.locator("casl-dynamic-app .dynamic-table tbody tr").filter({ hasText: "Alice Morgan" });
  await expect(alice.getByRole("button", { name: "Delete User" })).toBeDisabled();
});

test("applies custom SQL and seeds while keeping the saved ability", async ({ page }) => {
  let headers: Record<string, string> = {};
  page.on("request", (request) => {
    if (request.url().endsWith("/model") && request.method() === "GET") {
      const requestHeaders = request.headers();
      headers = Object.fromEntries(["x-playground-session", "x-playground-scenario", "x-playground-identity"]
        .map(name => [name, requestHeaders[name]]));
    }
  });
  await page.goto("/");
  const app = page.locator("casl-playground");
  await expect(app.locator("casl-dynamic-app .dynamic-nav")).toContainText("Project");
  expect(headers["x-playground-session"]).toBeTruthy();
  const policy = `export function rulesFor(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can('manage', 'Team');
    can('read', 'User');
    return build();
  }`;
  await page.evaluate(async ({ headers, policy }) => {
    const response = await fetch("/api/casl-playground/ability", { method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ source: policy }) });
    if (!response.ok) throw new Error(await response.text());
  }, { headers, policy });
  await app.getByRole("button", { name: "Schema & Seeds" }).click();
  const sql = `CREATE TABLE teams (code TEXT PRIMARY KEY, name TEXT NOT NULL, ownerId TEXT REFERENCES users(id));`;
  const seeds = { users: [{ id: "alice", name: "Alice", role: "projectAdmin", tenantId: "tenant-1" }], teams: [{ code: "core", name: "Core", ownerId: "alice" }] };
  await page.evaluate(({ sql, seeds }) => {
    const root = document.querySelector("casl-playground")!.shadowRoot!;
    for (const [language, value] of [["sql", sql], ["json", JSON.stringify(seeds, null, 2)]]) {
      const editor = root.querySelector("casl-schema-seeds")!.shadowRoot!.querySelector(`casl-schema-editor[language=${language}]`)!;
      editor.dispatchEvent(new CustomEvent("schema-input", { detail: value, bubbles: true }));
    }
  }, { sql, seeds });
  page.on("dialog", dialog => void dialog.accept());
  await app.getByRole("button", { name: "Apply schema and seeds" }).click();
  await expect(app.locator("casl-dynamic-app .dynamic-nav")).toContainText("Team");
  await app.locator("casl-dynamic-app .dynamic-nav").getByRole("button", { name: /Team/ }).click();
  await expect(app.locator("casl-dynamic-app .dynamic-table")).toContainText("Core");
  const status = await page.evaluate(async (headers) => {
    const key = encodeURIComponent(JSON.stringify({ id: "alice" }));
    return (await fetch(`/api/casl-playground/entities/users/${key}`, { method: "DELETE", headers })).status;
  }, headers);
  expect(status).toBe(400);
});
