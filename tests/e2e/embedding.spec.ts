import { expect, test, type Page } from '@playwright/test';

function instance(page: Page, session: string) {
  return page.locator(`casl-playground[session="${session}"]`);
}

async function embed(page: Page, session: string, attributes: Record<string, string>) {
  await page.evaluate(({ session, attributes }) => {
    const element = document.createElement('casl-playground');
    element.setAttribute('session', session);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    document.body.append(element);
  }, { session, attributes });
  return instance(page, session);
}

test('embedded use cases honor their initial preset and identity and keep records isolated', async ({ page }) => {
  await page.goto('/embed.html');
  const first = instance(page, 'embed-example');
  await expect(first).toHaveAttribute('mode', 'compact');
  await expect(first.getByRole('combobox', { name: 'ACL type' })).toHaveValue('rebac');
  await expect(first.getByRole('button', { name: 'Create Workspace' })).toBeDisabled();
  await first.getByRole('combobox', { name: 'Acting identity' }).selectOption('eli');
  await expect(first.getByRole('button', { name: 'Create Workspace' })).toBeEnabled();

  const second = await embed(page, 'second-embed', {
    'worker-url': '/casl-worker.js', 'worker-scope': '/', 'api-base': '/api/casl-playground',
    scenario: 'rbac', identity: 'noah', theme: 'dark',
  });
  await expect(second.getByRole('combobox', { name: 'ACL type' })).toHaveValue('rbac');
  await expect(second.getByRole('combobox', { name: 'Acting identity' })).toHaveValue('noah');
  await expect(second).toHaveAttribute('theme', 'dark');

  await first.getByRole('button', { name: 'Create Workspace' }).click();
  await first.getByRole('dialog').getByRole('textbox', { name: /^id\b/ }).fill('isolated-workspace');
  await first.getByRole('dialog').getByRole('textbox', { name: /^name\b/ }).fill('Isolated workspace');
  await first.getByRole('dialog').getByRole('textbox', { name: /^tenantId\b/ }).fill('tenant-1');
  await first.getByRole('button', { name: 'Create record' }).click();
  await expect(first.getByRole('cell', { name: 'Isolated workspace' })).toBeVisible();
  await expect(second.getByRole('cell', { name: 'Isolated workspace' })).toHaveCount(0);

  await page.evaluate(() => {
    const element = document.querySelector('casl-playground[session="embed-example"]')!;
    const container = document.createElement('main');
    document.body.append(container);
    container.append(element);
  });
  await expect(first.getByRole('cell', { name: 'Isolated workspace' })).toBeVisible();
});

test('host-managed workers serve the generated API and retain unrelated requests', async ({ page }) => {
  await page.goto('/host/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/host/host-sw.js', { type: 'module', scope: '/host/' });
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.addScriptTag({ url: '/casl-playground.js', type: 'module' });
  const conflicting = await embed(page, 'conflicting', {
    'worker-url': '/casl-worker.js', 'worker-scope': '/host/', 'api-base': '/host/api',
  });
  await expect(conflicting.getByRole('alert')).toContainText('already has a Service Worker');
  const managed = await embed(page, 'managed', { 'api-base': '/host/api' });
  await expect(managed.getByRole('cell', { name: 'name 1' })).toBeVisible();
  expect(await page.evaluate(async () => (await fetch('/host/host-owned')).text())).toBe('host worker response');
  expect(await page.evaluate(async () => (await fetch('/host/api-like/projects')).status)).toBe(404);
});

test('subdirectory deployment keeps policy and inspector visible at a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/nested/?scenario=abac');
  await expect(page.getByRole('combobox', { name: 'ACL type' })).toHaveValue('abac');
  await expect(page.getByRole('cell', { name: 'name 1' })).toBeVisible();
  const inspector = page.getByRole('region', { name: 'Request inspector' });
  await expect(inspector.getByRole('button', { name: 'Compose request' })).toBeEnabled();
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)).toContain('/nested/');
});
