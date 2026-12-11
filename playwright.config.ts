import { defineConfig, devices } from "@playwright/test";
import type { SerenityFixtures, SerenityWorkerFixtures } from "@serenity-js/playwright-test";

export default defineConfig<SerenityFixtures, SerenityWorkerFixtures>({
  workers: 2,
  reporter: [["list"], ["@serenity-js/playwright-test"]],
  projects: [
    { name: "e2e", testDir: "./tests/e2e", testMatch: "**/*.spec.ts" },
  ],
  use: {
    defaultActorName: "Serena",
    ...devices["Desktop Chrome"],
    baseURL: `http://127.0.0.1:${process.env.CASL_E2E_PORT ?? 4173}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node tests/serve-production.mjs",
    url: `http://127.0.0.1:${process.env.CASL_E2E_PORT ?? 4173}`,
    reuseExistingServer: false,
  },
});
