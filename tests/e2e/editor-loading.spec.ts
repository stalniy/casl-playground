import { expect, test } from '@playwright/test';

test('editor renders before its type declarations start loading', async ({ page }) => {
  const loadedAfterRender = new Set<string>();
  await page.route(/\/assets\/(policy|tsMode)-[^/]+\.js$/, async route => {
    if (await page.locator('casl-ability-editor .monaco-editor').count()) {
      loadedAfterRender.add(new URL(route.request().url()).pathname.split('/').pop()!.split('-')[0]);
    }
    await route.continue();
  });

  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'CASL policy' })).toBeVisible();
  await expect.poll(() => [...loadedAfterRender].sort()).toEqual(['policy', 'tsMode']);
});
