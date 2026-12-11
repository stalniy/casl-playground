import { expect, test } from "@playwright/test";

test("downloads the active PostgreSQL dump from the worker", async ({
  page,
}) => {
  let headers: Record<string, string> = {};
  page.on("request", (request) => {
    if (request.url().endsWith("/model") && request.method() === "GET") {
      const values = request.headers();
      headers = Object.fromEntries(
        [
          "x-playground-session",
          "x-playground-scenario",
          "x-playground-identity",
        ].map(name => [name, values[name]]),
      );
    }
  });
  await page.goto("/");
  await expect(page.locator("casl-dynamic-app .dynamic-nav")).toContainText(
    "Project",
  );
  const dump = await page.evaluate(async (requestHeaders) => {
    const response = await fetch("/api/casl-playground/database", {
      headers: requestHeaders,
    });
    return {
      status: response.status,
      type: response.headers.get("content-type"),
      disposition: response.headers.get("content-disposition"),
      text: await response.text(),
    };
  }, headers);
  expect(dump.status).toBe(200);
  expect(dump.type).toContain("application/sql");
  expect(dump.disposition).toContain(".sql");
  expect(dump.text).toContain("CREATE TABLE public.projects");
  expect(dump.text).toContain("Atlas API");
});

test("edits a declared relation through the entity form", async ({ page }) => {
  await page.goto("/?scenario=abac");
  const app = page.locator("casl-dynamic-app");
  await expect(app.locator(".dynamic-nav")).toContainText("Project");
  await app.getByLabel("Current user").selectOption("eli");
  await app
    .locator(".dynamic-nav")
    .getByRole("button", { name: /Project / })
    .first()
    .click();
  const atlas = app
    .locator(".dynamic-table tbody tr")
    .filter({ hasText: "Atlas API" });
  await expect(
    atlas.getByRole("button", { name: "Edit Project" }),
  ).toBeEnabled();
  await atlas.getByRole("button", { name: "Edit Project" }).click();
  const members = app.locator("select[name=\"array:members\"]");
  await members.selectOption([
    { label: "Alice Morgan" },
    { label: "Maya Patel" },
  ]);
  const patch = page.waitForRequest(
    request =>
      request.method() === "PATCH"
      && request.url().includes("/entities/projects/"),
  );
  await app.getByRole("button", { name: "Save", exact: true }).click();
  expect((await patch).postDataJSON().members).toEqual([
    { id: "alice" },
    { id: "maya" },
  ]);
  await expect(app.locator("dialog")).not.toBeVisible();
  await atlas.getByRole("button", { name: "Edit Project" }).click();
  await expect(members.locator("option:checked")).toHaveCount(2);
});

test("preserves unreadable assignments when saving other fields", async ({
  page,
}) => {
  let headers: Record<string, string> = {};
  page.on("request", (request) => {
    if (request.url().endsWith("/model") && request.method() === "GET") {
      const values = request.headers();
      headers = Object.fromEntries(
        [
          "x-playground-session",
          "x-playground-scenario",
          "x-playground-identity",
        ].map(name => [name, values[name]]),
      );
    }
  });
  await page.goto("/?scenario=abac");
  await expect(page.locator("casl-dynamic-app .dynamic-nav")).toContainText(
    "Project",
  );
  const applied = await page.evaluate(async (requestHeaders) => {
    const policy = `export function rulesFor(user) { const { can, build } = new AbilityBuilder(createMongoAbility); can('manage', 'Team'); can('manage', 'TeamMember'); can('read', 'User', { tenantId: user.tenantId }); return build(); }`;
    const sql = `CREATE TABLE teams (id text primary key default gen_random_uuid()::text, name text not null);
CREATE TABLE team_members (team_id text references teams(id), user_id text references users(id), primary key (team_id, user_id));
-- @relation teams.members -> users via team_members(team_id, user_id)`;
    const seeds = {
      users: [
        {
          id: "alice",
          name: "Alice",
          role: "projectAdmin",
          tenantId: "tenant-1",
        },
        {
          id: "noah",
          name: "Noah",
          role: "projectAdmin",
          tenantId: "tenant-2",
        },
      ],
      teams: [{ id: "team", name: "Team" }],
      team_members: [
        { team_id: "team", user_id: "alice" },
        { team_id: "team", user_id: "noah" },
      ],
    };
    const options = {
      headers: { ...requestHeaders, "content-type": "application/json" },
    };
    const policyResponse = await fetch("/api/casl-playground/ability", {
      ...options,
      method: "PUT",
      body: JSON.stringify({ source: policy }),
    });
    const modelResponse = await fetch("/api/casl-playground/model", {
      ...options,
      method: "PUT",
      body: JSON.stringify({ sql, seeds }),
    });
    return [policyResponse.status, modelResponse.status];
  }, headers);
  expect(applied).toEqual([200, 200]);
  await page.reload();
  const app = page.locator("casl-dynamic-app");
  await app
    .locator(".dynamic-nav")
    .getByRole("button", { name: /Team / })
    .click();
  await app.getByRole("button", { name: "Edit Team" }).click();
  await expect(
    app.getByText(
      "Contains a restricted assignment; selections are preserved.",
    ),
  ).toBeVisible();
  await expect(app.locator("select[name=\"array:members\"]")).toBeDisabled();
  await app.locator("input[name=\"name\"]").fill("Renamed");
  const patch = page.waitForRequest(
    request =>
      request.method() === "PATCH"
      && request.url().includes("/entities/teams/"),
  );
  await app.getByRole("button", { name: "Save", exact: true }).click();
  expect((await patch).postDataJSON()).toEqual({ name: "Renamed" });
  await expect(app.locator("dialog")).not.toBeVisible();
  const record = await page.evaluate(async (requestHeaders) => {
    const key = encodeURIComponent(JSON.stringify({ id: "team" }));
    return (
      await fetch(`/api/casl-playground/entities/teams/${key}`, {
        headers: { ...requestHeaders, "x-playground-identity": "noah" },
      })
    ).json();
  }, headers);
  expect(record.members).toEqual([{ id: "noah" }]);
});
