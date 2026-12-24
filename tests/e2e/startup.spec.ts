import { expect } from "@playwright/test";
import { test } from "./screenplay/test";

test("startup is visible before JavaScript loads and clears when the playground is ready", async ({ page }) => {
  let releaseModule!: () => void;
  const moduleGate = new Promise<void>((resolve) => {
    releaseModule = resolve;
  });
  await page.route("**/index.js", async (route) => {
    await moduleGate;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  const startup = page.locator(".startup");
  const playground = page.locator("casl-playground");
  try {
    await expect(startup.getByRole("status")).toHaveText("Starting the browser runtime…");
    await expect(playground).toHaveJSProperty("inert", true);
  }
  finally {
    releaseModule();
  }
  await expect(startup).toBeHidden({ timeout: 15_000 });
  await expect(playground).toHaveJSProperty("inert", false);
  await expect(page.getByRole("button", { name: "Reset session" })).toBeEnabled();
});

test("a runtime startup failure reveals retry without replaying the loading screen", async ({ page }) => {
  await page.addInitScript(() => {
    const workers = navigator.serviceWorker;
    const register = workers.register;
    workers.register = async () => {
      workers.register = register;
      throw new Error("Service Worker registration failed");
    };
  });
  await page.goto("/");
  const startup = page.locator(".startup");
  await expect(startup).toBeHidden();
  await expect(page.getByRole("alert").filter({ hasText: "Service Worker registration failed" })).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reset session" })).toBeEnabled({ timeout: 15_000 });
  await expect(startup).toBeHidden();
});

test("a failed playground module shows a reload link", async ({ page }) => {
  await page.route("**/casl-playground.js", route => route.abort());
  await page.goto("/");
  const startup = page.locator(".startup");
  await expect(startup.getByRole("status")).toHaveText("The playground could not load.");
  await expect(startup.getByRole("link", { name: "Reload playground" })).toBeVisible();
});
