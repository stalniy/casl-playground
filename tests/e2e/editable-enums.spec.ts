import { expect, test } from "@playwright/test";

test("role and tenant controls offer only the labels in the edited schema", async ({ page }) => {
  let headers: Record<string, string> = {};
  page.on("request", (request) => {
    if (request.url().endsWith("/model") && request.method() === "GET") {
      const values = request.headers();
      headers = Object.fromEntries(
        ["x-playground-session", "x-playground-scenario", "x-playground-identity"]
          .map(name => [name, values[name]]),
      );
    }
  });
  await page.goto("/?scenario=abac");
  await expect(page.locator("casl-dynamic-app .dynamic-nav")).toContainText("Project");
  const statuses = await page.evaluate(async (requestHeaders) => {
    const policy = `export function rulesFor(user) { const { can, build } = new AbilityBuilder(createMongoAbility); can('manage', 'User'); return build(); }`;
    const sql = `CREATE TYPE role AS ENUM ('reader', 'editor');
CREATE TYPE tenant AS ENUM ('east', 'west');
CREATE TABLE teams (code TEXT PRIMARY KEY, name TEXT NOT NULL);`;
    const seeds = { users: [{ id: "alice", name: "Alice", role: "reader", tenantId: "east" }], teams: [{ code: "core", name: "Core" }] };
    const options = { headers: { ...requestHeaders, "content-type": "application/json" }, method: "PUT" };
    const ability = await fetch("/api/casl-playground/ability", { ...options, body: JSON.stringify({ source: policy }) });
    const model = await fetch("/api/casl-playground/model", { ...options, body: JSON.stringify({ sql, seeds }) });
    return [ability.status, model.status];
  }, headers);
  expect(statuses).toEqual([200, 200]);
  await page.reload();
  const app = page.locator("casl-dynamic-app");
  await app.locator(".dynamic-nav").getByRole("button", { name: /User / }).click();
  await app.getByRole("button", { name: "Edit User" }).click();
  const role = app.locator("select[name=\"role\"]");
  const tenant = app.locator("select[name=\"tenantId\"]");
  await expect(role.locator("option")).toHaveText(["reader", "editor"]);
  await expect(tenant.locator("option")).toHaveText(["east", "west"]);
  await role.selectOption("editor");
  await tenant.selectOption("west");
  await app.getByRole("button", { name: "Save", exact: true }).click();
  await expect(app.locator("dialog")).not.toBeVisible();
  await app.getByRole("button", { name: "Edit User" }).click();
  await expect(role).toHaveValue("editor");
  await expect(tenant).toHaveValue("west");
});
