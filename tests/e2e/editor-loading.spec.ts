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

test('policy editor syntax colors its TypeScript tokens', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator('casl-ability-editor');
  await expect(page.getByRole('textbox', { name: 'CASL policy' })).toBeVisible();
  const comment = editor.locator('.view-line .mtk3').first();
  await expect(comment).toBeVisible();
  const textColor = await editor.locator('.view-line .mtk1').first().evaluate(element => getComputedStyle(element).color);
  await expect.poll(() => comment.evaluate(element => getComputedStyle(element).color)).not.toBe(textColor);
});
