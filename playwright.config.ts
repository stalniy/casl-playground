import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  projects: [
    { name: 'e2e', testDir: './tests', testMatch: '**/*.e2e.ts' },
    { name: 'screenplay', testDir: './tests/screenplay', testMatch: '**/*.spec.ts' },
  ],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node tests/serve-production.mjs',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
