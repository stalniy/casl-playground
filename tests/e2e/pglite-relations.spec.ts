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
