import { expect, test, type Page } from '@playwright/test';
import type { CaslPlayground } from '../src/components/casl-playground';
import type { HttpTrace } from '../src/inspector/types';
import type { Project } from '../src/app/domain';

type ApiOptions = { scenario?: string; identity?: string; session?: string; mode?: string; method?: string; body?: object };

function request(page: Page, path: string, options: ApiOptions = {}) {
  return page.evaluate(async ({ path, options }) => {
    const headers = {
      'content-type': 'application/json',
      'x-playground-session': options.session ?? 'standalone',
      'x-playground-scenario': options.scenario ?? 'abac',
      'x-playground-identity': options.identity ?? 'alice',
      'x-playground-relationships': options.mode ?? 'denormalized',
      'x-request-id': crypto.randomUUID(),
    };
    const response = await fetch('/api/casl-playground' + path, {
      method: options.method ?? 'GET', headers, body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, text, id: headers['x-request-id'] };
  }, { path, options });
}

async function start(page: Page, path = '/') {
  await page.goto(path);
  await expect(page.locator('.runtime')).toHaveAttribute('data-state', 'ready');
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toContain('casl-worker.js');
}

test('standalone UI and API enforce ABAC, with real request, matching rule, SQL and replay traces', async ({ page }) => {
  await start(page, '/?scenario=abac');
  await expect(page.getByRole('button', { name: 'Atlas API', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Orbit Launch', exact: true })).toHaveCount(0);
  await expect(page.getByText('tenant-1', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener('casl-request', event => {
      const current = window as Window & { traces?: HttpTrace[] };
      (current.traces ??= []).push((event as CustomEvent<{ trace: HttpTrace }>).detail.trace);
    });
  });
  await page.getByLabel('Current user').selectOption('maya');
  const atlas = page.locator('.record').filter({ hasText: 'Atlas API' });
  await expect(atlas.getByRole('button', { name: /Edit/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Compose request' }).click();
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('PATCH /projects/atlas · HTTP 403')).toBeVisible();
  const trace = page.locator('.execution-trace');
  await expect(trace.getByText('0 returned', { exact: true }).last()).toBeVisible();
  await expect(trace.locator('[data-step="check"] code')).toHaveText('ability.can("update", "Project") // false');
  await expect(trace.locator('[data-step="response"]')).toContainText('HTTP 403');
  await page.getByRole('button', { name: 'Headers & body' }).click();
  await expect(page.getByText('Atlas API updated', { exact: false }).last()).toBeVisible();
  await page.getByLabel('Current user').selectOption('alice');
  const replay = page.getByRole('button', { name: 'Replay', exact: true });
  await replay.click();
  const composer = page.getByRole('dialog', { name: 'Compose request' });
  await expect(composer.getByLabel('Method')).toHaveValue('PATCH');
  await expect(composer.getByLabel(/Path within/)).toHaveValue('/projects/atlas');
  await expect(composer.getByLabel('JSON body')).toHaveValue('{\n  "name": "Atlas API updated"\n}');
  const headers = composer.getByLabel('Request headers (JSON object)');
  expect(JSON.parse(await headers.inputValue())).toMatchObject({ 'content-type': 'application/json' });
  await expect(composer).toContainText('identity (maya)');
  const deniedReplays = page.locator('.request-row').filter({ hasText: /PATCH[\s\S]*403/ });
  await expect(deniedReplays).toHaveCount(1);
  await composer.getByLabel(/Path within/).fill('/projects/atlas?source=replay');
  await composer.getByLabel('JSON body').fill('{"name":"Edited replay"}');
  await headers.fill('{"x-example":"replayed"}');
  await composer.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('PATCH /projects/atlas?source=replay · HTTP 403')).toBeVisible();
  await expect(deniedReplays).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => (window as Window & { traces?: HttpTrace[] }).traces?.find(
    trace => new URL(trace.url).search === '?source=replay'))).toMatchObject({
    identity: 'maya', request: { body: '{"name":"Edited replay"}', headers: { 'x-example': 'replayed' } },
  });
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.locator('.request-row')).toHaveCount(0);

  const sameRole = await request(page, '/projects', { identity: 'noah' });
  expect(JSON.parse(sameRole.text).map((row: Project) => row.id)).toEqual(['orbit-launch']);
  expect((await request(page, '/projects/orbit-launch')).status).toBe(403);
  const denied = await request(page, '/projects/orbit-launch', { method: 'PATCH', body: { name: 'Out of tenant' } });
  expect(denied.status).toBe(403);
  const allowed = await request(page, '/projects/atlas', { method: 'PATCH', body: { name: 'Edited through HTTP' } });
  expect(allowed.status).toBe(200);
  expect((await request(page, '/projects/atlas', { method: 'PATCH', body: { tenantId: 'tenant-2' } })).status).toBe(400);
  expect((await request(page, '/projects/atlas', { method: 'DELETE' })).status).toBe(403);
  await expect.poll(() => page.evaluate(id => {
    const current = window as Window & { traces?: HttpTrace[] };
    return current.traces?.find(trace => trace.id === id);
  }, allowed.id)).toMatchObject({
    status: 200, method: 'PATCH',
    steps: [
      expect.objectContaining({ kind: 'sql', statement: expect.objectContaining({ params: ['alice'], rows: 1 }) }),
      expect.objectContaining({ kind: 'identity', user: expect.objectContaining({ id: 'alice' }) }),
      expect.objectContaining({ kind: 'check', decision: expect.objectContaining({ stage: 'type', allowed: true }) }),
      expect.objectContaining({ kind: 'predicate', filter: expect.objectContaining({ params: ['tenant-1'] }) }),
      expect.objectContaining({ kind: 'sql', statement: expect.objectContaining({ params: ['atlas', 'tenant-1'], rows: 1 }) }),
      expect.objectContaining({ kind: 'check', decision: expect.objectContaining({ resourceState: 'Current record', allowed: true }) }),
      expect.objectContaining({ kind: 'check', decision: expect.objectContaining({ resourceState: 'Proposed record', allowed: true }) }),
      expect.objectContaining({ kind: 'sql', statement: expect.objectContaining({ affected: 1 }) }),
      { kind: 'response', status: 200 },
    ],
    authorization: expect.arrayContaining([expect.objectContaining({ stage: 'object', allowed: true, matchingRule: expect.objectContaining({ subject: 'Project' }) })]),
    sql: expect.arrayContaining([expect.objectContaining({
      sql: expect.stringMatching(/^UPDATE projects .*tenantId/),
      params: ['Edited through HTTP', 'atlas', 'tenant-1'], affected: 1,
    })]),
  });
  await page.getByRole('button', { name: /PATCH \/projects\/atlas 200/ }).click();
  await expect(trace.locator('li').first()).toContainText('SELECT id, name, role, tenantId FROM users WHERE id = ?');
  await expect(trace.locator('li').first()).toContainText('["alice"]');
  await expect(trace.locator('[data-step="identity"]')).toContainText('alice');
  await expect(trace.locator('[data-step="predicate"]')).toContainText('accessibleBy(ability, "abac", "update", "Project")');
  await expect(trace.locator('[data-step="sql"]').last()).toContainText('1 affected');
  await expect(trace.locator('li').last()).toContainText('HTTP 200');
  await page.getByRole('button', { name: /PATCH \/projects\/orbit-launch 403/ }).click();
  await expect(trace.locator('[data-step="check"] code')).toHaveText('ability.can("update", "Project") // true');
  await expect(trace.locator('[data-step="sql"]').last()).toContainText('0 returned');
  await expect(trace.locator('li').last()).toContainText('HTTP 403');
});

test('workspace edits persist across reloads and Service Worker termination, with serialized mutations and reset', async ({ page, context }) => {
  await start(page);
  await page.getByLabel('Current user').selectOption('eli');
  await page.getByRole('button', { name: 'New workspace' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Sync lab');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sync lab', exact: true })).toBeVisible();
  const statuses = await Promise.all(['One', 'Two', 'Three'].map(name =>
    request(page, '/workspaces', { identity: 'eli', method: 'POST', body: { name } })));
  expect(statuses.map(status => status.status)).toEqual([201, 201, 201]);
  const cdp = await context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.reload();
  await expect(page.getByText('Service Worker active')).toBeVisible();
  await page.getByLabel('Current user').selectOption('eli');
  for (const name of ['Sync lab', 'One', 'Two', 'Three']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download SQLite' }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('casl-abac.sqlite');

  const one = page.locator('.record').filter({ has: page.getByRole('button', { name: 'One', exact: true }) });
  await one.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Renamed');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const renamed = page.locator('.record').filter({ has: page.getByRole('button', { name: 'Renamed', exact: true }) });
  await renamed.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm delete', exact: true }).click();
  await expect(renamed).toHaveCount(0);
  expect((await request(page, '/workspaces/platform', { identity: 'eli', method: 'DELETE' })).status).toBe(409);

  await page.getByRole('button', { name: 'RBAC', exact: true }).click();
  await expect(page).toHaveURL(/scenario=rbac/);
  await expect(page.getByRole('button', { name: 'Orbit Launch', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'ABAC', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sync lab', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reset scenario' }).click();
  await page.getByRole('button', { name: 'Confirm reset' }).click();
  await expect(page.getByRole('button', { name: 'Sync lab', exact: true })).toHaveCount(0);

  expect((await request(page, '/workspaces', { scenario: 'rbac', identity: 'eli', method: 'POST', body: { name: 'Other scenario' } })).status).toBe(201);
  await page.getByRole('button', { name: 'Reset session' }).click();
  await page.getByRole('button', { name: 'Confirm reset' }).click();
  await expect(page.getByRole('button', { name: 'Reset session' })).toBeVisible();
  expect((await request(page, '/workspaces', { scenario: 'rbac', identity: 'eli' })).text).not.toContain('Other scenario');
});

test('ReBAC live changes affect both object checks and SQL predicates', async ({ page }) => {
  await start(page, '/?scenario=rebac');
  const studio = page.locator('.record').filter({ hasText: 'Design System' });
  await expect(studio.getByRole('button', { name: /Edit/ })).toBeDisabled();
  const edit = (mode: string) => request(page, '/projects/studio', { scenario: 'rebac', mode, method: 'PATCH', body: { status: 'active' } });
  expect((await edit('denormalized')).status).toBe(403);
  await page.getByLabel('Relationship approach').selectOption('sql');
  await expect(studio.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();
  expect((await edit('sql')).status).toBe(200);
  await page.getByLabel('Relationship approach').selectOption('denormalized');
  await page.getByLabel('Current user').selectOption('eli');
  const design = page.locator('.record').filter({ has: page.getByRole('button', { name: 'Design', exact: true }) });
  await design.getByRole('button', { name: 'Relationships' }).click();
  await page.getByRole('button', { name: 'Apply change' }).click();
  await expect.poll(async () => (await edit('denormalized')).status).toBe(200);
  expect((await request(page, '/workspaces/design/relationships', { scenario: 'rebac', method: 'PATCH',
    body: { kind: 'workspaceMember', userId: 'alice', enabled: false } })).status).toBe(403);
  expect((await request(page, '/workspaces/design/relationships', { identity: 'eli', scenario: 'rebac', method: 'PATCH',
    body: { kind: 'workspaceMember', userId: 'noah', enabled: true } })).status).toBe(400);
  expect((await request(page, '/workspaces/design/relationships', { identity: 'eli', scenario: 'rebac', method: 'PATCH',
    body: { kind: 'projectAdmin', projectId: 'studio', userId: 'alice', enabled: false } })).status).toBe(200);
  expect((await edit('denormalized')).status).toBe(403);
  expect((await edit('sql')).status).toBe(403);
});

test('plain HTML embed, public properties, lifecycle and instance state isolation', async ({ page }) => {
  await start(page, '/embed.html');
  const first = page.locator('casl-playground').first();
  await expect(first).toHaveAttribute('mode', 'compact');
  await expect(first.getByRole('heading', { name: 'Application' })).toBeVisible();
  await expect(first.getByRole('heading', { name: 'Authorization' })).toBeHidden();
  await first.getByRole('button', { name: 'Authorization', exact: true }).click();
  await expect(first.getByRole('heading', { name: 'Authorization' })).toBeVisible();
  await page.evaluate(() => {
    const original = document.querySelector('casl-playground')!;
    const duplicate = document.createElement('casl-playground');
    duplicate.workerUrl = original.workerUrl;
    duplicate.workerScope = original.workerScope;
    duplicate.mode = 'compact';
    duplicate.theme = 'dark';
    duplicate.identity = 'noah';
    document.body.append(duplicate);
    original.scenario = 'abac';
    original.theme = 'light';
  });
  const second = page.locator('casl-playground').last();
  await expect(second.getByText('Service Worker active')).toBeVisible();
  await expect(second.getByRole('button', { name: 'Orbit Launch' })).toBeVisible();
  await expect(second).toHaveAttribute('theme', 'dark');
  await first.getByRole('button', { name: 'Application', exact: true }).click();
  await expect(first.getByRole('button', { name: 'Atlas API' })).toBeVisible();
  const updated = await request(page, '/projects/atlas', { session: 'embed-example', method: 'PATCH', body: { name: 'Embed-only change' } });
  expect(updated.status).toBe(200);
  expect((await request(page, '/projects/atlas', { session: 'another-embed' })).text).toContain('Atlas API');
  await page.evaluate(() => {
    const el: CaslPlayground = document.querySelector('casl-playground')!;
    el.remove();
    document.body.prepend(el);
  });
  await expect(first.getByRole('button', { name: 'Embed-only change' })).toBeVisible();
});

test('scoped worker assets and host-managed worker integration coexist with unrelated fetches', async ({ page }) => {
  await page.goto('/host/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/host/host-sw.js', { type: 'module' });
    if (!navigator.serviceWorker.controller) await new Promise<void>(resolve =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
    const script = document.createElement('script');
    script.src = '/casl-playground.js';
    script.type = 'module';
    document.body.append(script);
    const embedded = document.createElement('casl-playground');
    embedded.setAttribute('worker-url', '/casl-worker.js');
    embedded.setAttribute('api-base', '/host/api');
    document.body.append(embedded);
  });
  await expect(page.getByRole('alert')).toContainText('already has a Service Worker');
  await page.locator('casl-playground').evaluate(element => element.removeAttribute('worker-url'));
  await expect(page.getByText('Service Worker active')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Atlas API' })).toBeVisible();
  const result = await page.evaluate(async () => {
    const a = await fetch('/host/host-owned');
    const b = await fetch('/host/outside');
    const c = await fetch('/host/api-lookalike');
    const d = await fetch('/host/api/missing', { headers: {
      'x-playground-session': 'host-test', 'x-playground-scenario': 'abac', 'x-playground-identity': 'alice',
    } });
    return [await a.text(), b.headers.get('x-casl-playground'), c.headers.get('x-casl-playground'),
      d.status, d.headers.get('x-casl-playground'), navigator.serviceWorker.controller?.scriptURL];
  });
  expect(result).toEqual(['host worker response', null, null, 404, '1', 'http://127.0.0.1:4173/host/host-sw.js']);
});

test('production works at a subdirectory and responds to a narrow container', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, '/nested/?scenario=abac');
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope);
  expect(scope).toBe('http://127.0.0.1:4173/nested/');
  await expect(page.getByRole('button', { name: 'Atlas API', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Request inspector' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Application' })).toBeHidden();
  await expect(page.getByRole('button', { name: /GET \/projects 200/ })).toBeVisible();
  await page.getByRole('button', { name: 'RBAC', exact: true }).click();
  await expect(page).toHaveURL(/scenario=rbac/);
  await page.goBack();
  await expect(page).toHaveURL(/scenario=abac/);
  await page.getByRole('button', { name: 'Application', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Atlas API', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Orbit Launch', exact: true })).toHaveCount(0);
});

test('edits highlighted ability code and applies it to controls, HTTP and SQLite', async ({ page }) => {
  await start(page);
  const authorization = page.locator('.authorize');
  await expect(authorization.locator('code .token-keyword').first()).toHaveText('function');
  await expect(authorization.locator('code .token-string').first()).toBeVisible();
  const original = (await authorization.locator('code').textContent())!;
  const draft = original
    .replace('{ can, build }', '{ can, cannot, build }')
    .replace("  return build();", "  cannot('read', 'Project', { id: 'studio' });\n  cannot('update', 'Project', { id: 'atlas' });\n  return build();");
  await authorization.getByRole('button', { name: 'Edit ability' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit ability' });
  const editor = dialog.getByRole('textbox', { name: 'Ability definition' });
  await expect(editor.locator('.token-keyword').first()).toHaveText('function');
  await editor.fill(draft);
  await dialog.getByRole('button', { name: 'Save & apply' }).click();
  await expect(authorization.getByRole('status')).toContainText('Ability applied');
  await expect(page.getByRole('button', { name: 'Design System', exact: true })).toHaveCount(0);
  const atlas = page.locator('.record').filter({ hasText: 'Atlas API' });
  await expect(atlas.getByRole('button', { name: /Edit/ })).toBeDisabled();
  const collection = await request(page, '/projects');
  expect(JSON.parse(collection.text).map((row: Project) => row.id)).toEqual(['atlas', 'beacon']);
  expect((await request(page, '/projects/atlas', { method: 'PATCH', body: { name: 'Denied update' } })).status).toBe(403);

  await authorization.getByRole('button', { name: 'Edit ability' }).click();
  await editor.fill(draft.replace('  return build();', '  globalThis.alert("invalid");\n  return build();'));
  await dialog.getByRole('button', { name: 'Save & apply' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Unsupported statement');
  expect((await request(page, '/projects')).text).not.toContain('Design System');
  await page.reload();
  await expect(authorization.getByRole('button', { name: 'Restore default' })).toBeVisible();

  await page.getByRole('button', { name: 'RBAC', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Design System', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'ABAC', exact: true }).click();
  await expect(authorization.getByRole('button', { name: 'Restore default' })).toBeVisible();
  await authorization.getByRole('button', { name: 'Restore default' }).click();
  await page.getByRole('dialog', { name: 'Restore default ability?' }).getByRole('button', { name: 'Restore default' }).click();
  await expect(page.getByRole('button', { name: 'Design System', exact: true })).toBeVisible();
});

test('honors reduced motion when switching tabs', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page);
  const authorization = page.locator('.authorize');
  await expect(authorization.getByRole('button', { name: 'API', exact: true })).toHaveCount(0);
  await expect(authorization.getByRole('button', { name: 'SQL', exact: true })).toHaveCount(0);
  await authorization.getByRole('button', { name: 'UI', exact: true }).click();
  await expect(authorization.getByText('UI implementation', { exact: true })).toBeVisible();
  expect(await authorization.evaluate(panel => panel.getAnimations({ subtree: true }).length)).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const emitted = await authorization.evaluate(panel => new Promise<boolean>(resolve => {
    panel.addEventListener('animationstart', () => resolve(true), { once: true });
    const ability = [...panel.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Ability');
    ability?.click();
    setTimeout(() => resolve(false), 500);
  }));
  expect(emitted).toBe(true);
});

test('forms and confirmations open modally, keep validation visible, and return focus', async ({ page }) => {
  await start(page);
  const reset = page.getByRole('button', { name: 'Reset scenario' });
  await reset.click();
  const confirm = page.getByRole('dialog', { name: 'Reset scenario?' });
  await expect(confirm).toBeVisible();
  expect(await confirm.evaluate(element => element.matches(':modal'))).toBe(true);
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(reset).toBeFocused();

  const compose = page.getByRole('button', { name: 'Compose request' });
  await compose.click();
  const request = page.getByRole('dialog', { name: 'Compose request' });
  await expect(request.getByLabel(/Path within/)).toBeFocused();
  await request.getByLabel('Request headers (JSON object)').fill('{"x-example":42}');
  await request.getByRole('button', { name: 'Send request' }).click();
  await expect(request.getByRole('alert')).toHaveText('Headers must be a JSON object with string values.');
  await request.getByRole('button', { name: 'Cancel' }).click();
  await expect(compose).toBeFocused();

  await page.getByLabel('Current user').selectOption('eli');
  const workspace = page.locator('.record').filter({ has: page.getByRole('button', { name: 'Platform', exact: true }) });
  await workspace.getByRole('button', { name: 'Delete', exact: true }).click();
  const deletion = page.getByRole('dialog', { name: 'Delete Platform?' });
  await deletion.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(deletion.getByRole('alert')).toContainText('The workspace still contains projects.');
  await deletion.getByRole('button', { name: 'Cancel' }).click();
  await expect(workspace.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
});

test('nests visible projects in their workspace while respecting workspace and tenant access', async ({ page }) => {
  await start(page);
  const platform = page.locator('.workspace-group[data-workspace-id="platform"]');
  const design = page.locator('.workspace-group[data-workspace-id="design"]');
  const orbit = page.locator('.workspace-group[data-workspace-id="orbit"]');
  await expect(platform.getByRole('heading', { name: 'Workspace platform' })).toBeVisible();
  await expect(platform.locator('.workspace-header').getByRole('button')).toHaveCount(0);
  await expect(platform.getByRole('list', { name: 'Projects' }).getByRole('button', { name: 'Atlas API', exact: true })).toBeVisible();
  await expect(platform.getByRole('button', { name: 'Beacon Dashboard', exact: true })).toBeVisible();
  await expect(design.getByRole('button', { name: 'Design System', exact: true })).toBeVisible();
  await expect(orbit).toHaveCount(0);

  await page.getByLabel('Current user').selectOption('eli');
  await expect(platform.getByRole('heading', { name: 'Platform', exact: true })).toBeVisible();
  await platform.locator('.workspace-header').getByRole('button', { name: 'Edit', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Edit workspace' });
  await rename.getByLabel('Name', { exact: true }).fill('Core Platform');
  await rename.getByRole('button', { name: 'Save' }).click();
  await expect(platform.getByRole('heading', { name: 'Core Platform', exact: true })).toBeVisible();
  await expect(platform.getByRole('button', { name: 'Atlas API', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'New workspace', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'New workspace' });
  await workspace.getByLabel('Name', { exact: true }).fill('Empty workspace');
  await workspace.getByRole('button', { name: 'Save' }).click();
  const empty = page.locator('.workspace-group').filter({ has: page.getByRole('heading', { name: 'Empty workspace' }) });
  await expect(empty).toContainText('No projects visible to this identity.');

  const authorization = page.locator('.authorize');
  const original = (await authorization.locator('code').textContent())!;
  await authorization.getByRole('button', { name: 'Edit ability' }).click();
  const policy = page.getByRole('dialog', { name: 'Edit ability' });
  await policy.getByRole('textbox', { name: 'Ability definition' }).fill(original.replace('  return build();',
    "  can('create', 'Project', { tenantId: user.tenantId });\n  return build();"));
  await policy.getByRole('button', { name: 'Save & apply' }).click();
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const project = page.getByRole('dialog', { name: 'New project' });
  await project.getByLabel('Name', { exact: true }).fill('A new project');
  await project.getByRole('combobox', { name: 'Workspace', exact: true }).selectOption({ label: 'Empty workspace' });
  await project.getByRole('button', { name: 'Save' }).click();
  await expect(empty.getByRole('list', { name: 'Projects' }).getByRole('button', { name: 'A new project' })).toBeVisible();

  await page.getByLabel('Current user').selectOption('noah');
  await expect(orbit.getByRole('button', { name: 'Orbit Launch', exact: true })).toBeVisible();
  await expect(platform).toHaveCount(0);
  await expect(design).toHaveCount(0);
});
