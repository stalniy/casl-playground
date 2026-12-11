import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  workers: 2,
  projects: [
    { name: "e2e", testDir: "./tests/e2e", testMatch: "**/*.spec.ts" },
  ],
  use: {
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
