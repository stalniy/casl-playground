import { test, expect } from "@playwright/test";

test("embedded playgrounds keep independent sessions and themes", async ({ page }) => {
  await page.goto("/embed.html");
  const first = page.locator("casl-playground[session=\"embed-example\"]");
  await expect(first.locator(".dynamic-table")).toContainText("Atlas API");
  await page.evaluate(() => {
    const second = document.createElement("casl-playground");
    for (const [name, value] of Object.entries({ "session": "second-embed", "mode": "compact", "scenario": "abac", "identity": "noah", "theme": "dark", "worker-url": "/casl-worker.js", "worker-scope": "/", "api-base": "/api/casl-playground" })) {
      second.setAttribute(name, value);
    }
    document.body.append(second);
  });
  const second = page.locator("casl-playground[session=\"second-embed\"]");
  await expect(second.locator(".dynamic-table")).toContainText("Orbit Launch");
  await first.getByRole("combobox", { name: "Theme" }).selectOption("light");
  await expect(first).toHaveAttribute("theme", "light");
  await expect(second).toHaveAttribute("theme", "dark");
  await page.evaluate(() => document.body.append(document.querySelector("casl-playground[session=\"embed-example\"]")!));
  await expect(first.locator(".dynamic-table")).toContainText("Atlas API");
});

test("host worker retains host routes while serving playground requests", async ({ page }) => {
  await page.goto("/host/");
  await page.evaluate(async () => navigator.serviceWorker.register("/host/host-sw.js", { scope: "/host/", type: "module" }));
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? "")).toContain("/host/host-sw.js");
  await page.addScriptTag({ type: "module", url: "/casl-playground.js" });
  await page.evaluate(() => {
    const app = document.createElement("casl-playground");
    app.setAttribute("session", "host-managed");
    app.setAttribute("api-base", "/host/api");
    document.body.append(app);
  });
  await expect(page.locator("casl-playground .dynamic-table")).toContainText("Atlas API");
  expect(await page.evaluate(async () => (await fetch("/host/host-owned")).text())).toBe("host worker response");
  expect(await page.evaluate(async () => (await fetch("/host/api/health")).text())).toContain("casl-playground");
});

test("subdirectory deployment shows generated records at a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/nested/?scenario=abac");
  const app = page.locator("casl-playground");
  await expect(app.locator(".dynamic-table")).toContainText("Atlas API");
  await app.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(app.getByRole("button", { name: "Schema & Seeds" })).toBeVisible();
  await app.getByRole("button", { name: "Application", exact: true }).click();
  await expect(app.locator(".dynamic-table")).toContainText("Atlas API");
});
