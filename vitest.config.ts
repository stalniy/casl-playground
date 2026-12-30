import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default defineConfig({
  test: {
    maxWorkers: 2,
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/*.test.{ts,js}"],
          testTimeout: 30_000,
          setupFiles: ["./tests/mock-ses-lockdown.ts"],
          globalSetup: ["./tests/create-database-snapshot.ts"],
        },
      },
      mergeConfig(viteConfig, {
        optimizeDeps: {
          exclude: ["monaco-editor", "@electric-sql/pglite"],
          entries: ["tests/components/**/*.test.ts", "src/ui/serviceWorker/worker.ts"],
        },
        test: {
          name: "components",
          include: ["tests/components/**/*.test.ts"],
          testTimeout: 30_000,
          expect: { poll: { timeout: 10_000 } },
          browser: {
            enabled: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
            headless: true,
          },
        },
      }),
    ],
  },
});
