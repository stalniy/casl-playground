import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["tests/*.test.ts"] } },
      mergeConfig(viteConfig, {
        optimizeDeps: { exclude: ["monaco-editor"] },
        test: {
          name: "components",
          include: ["tests/components/**/*.test.ts"],
          testTimeout: 15_000,
          expect: { poll: { timeout: 5_000 } },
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
