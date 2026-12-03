import { expect, test, type Page } from '@playwright/test';
import type { CaslObserveDetail, CaslPlayground } from '../src/components/casl-playground';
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

test('emits analytics about user actions and request outcomes without including playground data', async ({ page }) => {
  await page.addInitScript(() => {
    const observations: CaslObserveDetail[] = [];
    Object.assign(window, { observations });
    document.addEventListener('casl-observe', event => {
      if (event.bubbles && event.composed) observations.push(event.detail);
    });
  });
  const observations = () => page.evaluate(() => (window as Window & { observations?: CaslObserveDetail[] }).observations);
  const context = { scenario: 'abac', relationships: 'denormalized' };
  await start(page, '/?scenario=abac');
  await expect.poll(observations).toEqual([{ ...context, action: 'runtime', outcome: 'ready' }]);

  await page.getByLabel('Current user').selectOption('maya');
  await page.getByRole('button', { name: 'Compose request' }).click();
  const composer = page.getByRole('dialog', { name: 'Compose request' });
  const headers = composer.getByLabel('Request headers (JSON object)');
  await headers.fill('private invalid input');
  await composer.getByRole('button', { name: 'Send request' }).click();
  await headers.fill('{"x-example":"private header"}');
  await composer.getByLabel(/Path within/).fill('/projects/atlas?example=private-query');
  await composer.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('PATCH /projects/atlas?example=private-query · HTTP 403')).toBeVisible();
  await page.getByRole('button', { name: 'Compose request' }).click();
  expect(JSON.parse(await headers.inputValue())).toEqual({ 'x-example': 'private header' });
  await composer.getByLabel('Method').selectOption('GET');
  await composer.getByLabel(/Path within/).fill('/projects');
  await composer.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('GET /projects · HTTP 200')).toBeVisible();
  await expect.poll(observations).toEqual([
    { ...context, action: 'runtime', outcome: 'ready' },
    { ...context, action: 'identity-change', role: 'viewer' },
    { ...context, action: 'dialog-open', dialog: 'composer' },
    { ...context, action: 'request', operation: 'compose', outcome: 'invalid' },
    { ...context, action: 'request', operation: 'compose', outcome: 'http-error', status: 403 },
    { ...context, action: 'dialog-open', dialog: 'composer' },
    { ...context, action: 'request', operation: 'compose', outcome: 'success', status: 200 },
  ]);
});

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
  const atlas = page.getByRole('row').filter({ hasText: 'Atlas API' });
  await expect(atlas.getByRole('button', { name: /Edit/ })).toBeDisabled();
  await page.getByLabel('Current user').selectOption('alice');
  await page.getByRole('button', { name: 'Compose request' }).click();
  const composer = page.getByRole('dialog', { name: 'Compose request' });
  const sender = composer.getByLabel('Send as');
  await expect(sender).toHaveValue('alice');
  await sender.selectOption('maya');
  await composer.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('PATCH /projects/atlas · HTTP 403')).toBeVisible();
  await expect(page.getByLabel('Current user')).toHaveValue('alice');
  const trace = page.locator('.execution-trace');
  await expect(trace.getByText('0 returned', { exact: true }).last()).toBeVisible();
  await expect(trace.locator('[data-step="check"] code')).toHaveText('ability.can("update", "Project") // false');
  await expect(trace.locator('[data-step="response"]')).toContainText('HTTP 403');
  await page.getByRole('button', { name: 'Headers & body' }).click();
  await expect(page.getByText('Atlas API updated', { exact: false }).last()).toBeVisible();
  const replay = page.getByRole('button', { name: 'Replay', exact: true });
  await replay.click();
  await expect(composer.getByLabel('Method')).toHaveValue('PATCH');
  await expect(composer.getByLabel(/Path within/)).toHaveValue('/projects/atlas');
  await expect(composer.getByLabel('JSON body')).toHaveValue('{\n  "name": "Atlas API updated"\n}');
  const headers = composer.getByLabel('Request headers (JSON object)');
  expect(JSON.parse(await headers.inputValue())).toMatchObject({ 'content-type': 'application/json' });
  await expect(sender).toHaveValue('maya');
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
  await replay.click();
  const replayHeaders = await headers.inputValue();
  await sender.selectOption('alice');
  await expect(headers).toHaveValue(replayHeaders);
  await expect(composer.getByLabel('JSON body')).toHaveValue('{"name":"Edited replay"}');
  await composer.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('PATCH /projects/atlas?source=replay · HTTP 200')).toBeVisible();
  await expect(trace.locator('[data-step="identity"]')).toContainText('alice');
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
  await expect(trace.locator('[data-step="predicate"]')).toContainText("accessibleBy(ability, 'update').ofType('Project')");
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

  await page.getByRole('button', { name: 'One', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Renamed');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const renamed = page.getByRole('button', { name: 'Renamed', exact: true });
  await expect(renamed).toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: 'Delete workspace', exact: true }).click();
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
  const studio = page.getByRole('row').filter({ hasText: 'Design System' });
  const editButton = studio.getByRole('button', { name: 'Edit project', exact: true });
  await expect(editButton).toBeEnabled();
  await expect(studio.getByRole('button', { name: /^Members/ })).toBeDisabled();
  const edit = (mode: string) => request(page, '/projects/studio', { scenario: 'rebac', mode, method: 'PATCH', body: { status: 'active' } });
  expect((await edit('denormalized')).status).toBe(200);
  await page.getByLabel('Relationship approach').selectOption('sql');
  await expect(editButton).toBeEnabled();
  expect((await edit('sql')).status).toBe(200);
  await page.getByLabel('Relationship approach').selectOption('denormalized');
  await page.getByLabel('Current user').selectOption('eli');
  await studio.getByRole('button', { name: 'Members', exact: true }).click();
  const projectMembers = page.getByRole('dialog', { name: 'Project members · Design System' });
  await expect(projectMembers.getByRole('listitem')).toContainText('Alice Morgan');
  await projectMembers.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.getByRole('button', { name: 'Workspace members', exact: true }).click();
  const workspaceMembers = page.getByRole('dialog', { name: 'Workspace members · Design' });
  await workspaceMembers.getByLabel('User').selectOption('alice');
  await workspaceMembers.getByRole('button', { name: 'Apply change' }).click();
  await expect(workspaceMembers).toBeHidden();
  expect((await request(page, '/workspaces/design/relationships', { scenario: 'rebac', method: 'PATCH',
    body: { kind: 'workspaceMember', userId: 'alice', enabled: false } })).status).toBe(403);
  expect((await request(page, '/workspaces/design/relationships', { identity: 'eli', scenario: 'rebac', method: 'PATCH',
    body: { kind: 'workspaceMember', userId: 'noah', enabled: true } })).status).toBe(400);
  await studio.getByRole('button', { name: 'Members', exact: true }).click();
  await projectMembers.getByRole('button', { name: 'Remove Alice Morgan' }).click();
  await expect(projectMembers).toBeHidden();
  expect((await edit('denormalized')).status).toBe(403);
  expect((await edit('sql')).status).toBe(403);
  await studio.getByRole('button', { name: 'Members', exact: true }).click();
  await expect(projectMembers.getByText('No project admins yet.')).toBeVisible();
  await projectMembers.getByLabel('User').selectOption('alice');
  await projectMembers.getByRole('button', { name: 'Add project admin' }).click();
  await expect(projectMembers).toBeHidden();
  expect((await edit('denormalized')).status).toBe(200);
  expect((await edit('sql')).status).toBe(200);
});

test('a user added in the modal persists and can become a project admin', async ({ page }) => {
  await start(page, '/?scenario=rebac');
  const users = page.getByLabel('Current user');
  await users.selectOption('eli');
  await page.getByRole('button', { name: 'Add user', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Add user' });
  await expect(form.getByLabel('Name')).toBeFocused();
  await form.getByLabel('Name').fill('Jordan Lee');
  await expect(form.getByLabel('Role')).toHaveValue('viewer');
  await expect(form.getByLabel('Tenant')).toHaveValue('tenant-1');
  await form.getByRole('button', { name: 'Add user', exact: true }).click();
  await expect(form).toBeHidden();
  await expect(users.getByRole('option', { name: 'Jordan Lee (viewer)' })).toBeAttached();
  await expect(users).toHaveValue('eli');
  expect((await request(page, '/users', { scenario: 'rebac', method: 'POST',
    body: { name: 'Invalid tenant', role: 'viewer', tenantId: 'missing' } })).status).toBe(400);

  await page.reload();
  await users.selectOption({ label: 'Jordan Lee (viewer)' });
  const studio = page.getByRole('row').filter({ hasText: 'Design System' });
  await expect(studio.getByRole('button', { name: /^Edit project/ })).toBeDisabled();
  await users.selectOption('eli');
  await studio.getByRole('button', { name: 'Members', exact: true }).click();
  const members = page.getByRole('dialog', { name: 'Project members · Design System' });
  await members.getByLabel('User').selectOption({ label: 'Jordan Lee' });
  await members.getByRole('button', { name: 'Add project admin' }).click();
  await expect(members).toBeHidden();
  await users.selectOption({ label: 'Jordan Lee (viewer)' });
  await expect(studio.getByRole('button', { name: 'Edit project', exact: true })).toBeEnabled();
  const identity = await users.inputValue();

  await page.getByRole('button', { name: 'ABAC', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add user', exact: true })).toBeEnabled();
  await expect(users.getByRole('option', { name: 'Jordan Lee (viewer)' })).toHaveCount(0);
  expect((await request(page, '/projects/studio', { scenario: 'rebac', identity, method: 'PATCH',
    body: { status: 'active' } })).status).toBe(200);
  await page.getByRole('button', { name: /PATCH \/projects\/studio 200/ }).click();
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  const composer = page.getByRole('dialog', { name: 'Compose request' });
  await expect(composer.getByLabel('Send as')).toHaveValue(identity);
  await expect(composer.getByRole('option', { name: 'Jordan Lee (viewer)' })).toBeAttached();
  await composer.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'ReBAC', exact: true }).click();
  await expect(users.getByRole('option', { name: 'Jordan Lee (viewer)' })).toBeAttached();
  await page.getByRole('button', { name: 'Reset scenario' }).click();
  await page.getByRole('button', { name: 'Confirm reset' }).click();
  await expect(users.getByRole('option', { name: 'Jordan Lee (viewer)' })).toHaveCount(0);
  await expect(users).toHaveValue('alice');
  await expect(studio.getByRole('button', { name: 'Edit project', exact: true })).toBeEnabled();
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

test('keeps feedback in reach and keyboard focus below the pinned header', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 480 });
  for (const path of ['/', '/embed.html']) {
    await start(page, path);
    const header = page.locator('.topbar');
    const feedback = page.getByRole('link', { name: /Questions & feedback/ });
    const claims = page.getByRole('button', { name: 'Claims', exact: true });
    const actions = page.getByRole('button', { name: 'Actions / Subjects', exact: true });

    await claims.focus();
    await claims.evaluate(button => window.scrollBy(0, button.getBoundingClientRect().top - 8));
    await page.keyboard.press('Tab');
    await expect(actions).toBeFocused();
    await expect.poll(async () => {
      const headerBox = (await header.boundingBox())!;
      const actionsBox = (await actions.boundingBox())!;
      return actionsBox.y - headerBox.y - headerBox.height;
    }).toBeGreaterThan(0);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(40);
    await expect.poll(async () => (await header.boundingBox())?.y).toBe(0);
    await expect(feedback).toBeInViewport({ ratio: 1 });
    await feedback.click({ trial: true });
  }
});

test('edits highlighted ability code and applies it to controls, HTTP and SQLite', async ({ page }) => {
  await start(page);
  const authorization = page.locator('.authorize');
  await expect(authorization.locator('code .token-keyword').first()).toHaveText('export');
  await expect(authorization.locator('code .token-string').first()).toBeVisible();
  const original = (await authorization.locator('code').textContent())!;
  const draft = original
    .replace('{ can, build }', '{ can, cannot, build }')
    .replace('  return build();', [
      "  cannot('read', 'Project', { id: 'studio' });",
      "  cannot('update', 'Project', { id: 'atlas' });",
      "  cannot('update', 'Project', { name: 'Restricted name' });",
      '  return build();',
    ].join('\n'));
  await authorization.getByRole('button', { name: 'Edit ability' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit ability' });
  const editor = dialog.getByRole('textbox', { name: 'Ability definition' });
  await expect(editor.locator('.token-keyword').first()).toHaveText('export');
  await editor.fill(draft);
  await dialog.getByRole('button', { name: 'Save & apply' }).click();
  await expect(authorization.getByRole('status')).toContainText('Ability applied');
  const proposed = await request(page, '/projects/beacon', { method: 'PATCH', body: { name: 'Restricted name' } });
  expect(proposed.status).toBe(403);
  expect(JSON.parse((await request(page, '/projects/beacon')).text).name).toBe('Beacon Dashboard');
  await expect(page.getByRole('button', { name: 'Design System', exact: true })).toHaveCount(0);
  const atlas = page.getByRole('row').filter({ hasText: 'Atlas API' });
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

test('shows saved ABAC rules with the current export in the snippet and editor', async ({ page }) => {
  await start(page, '/?scenario=abac');
  const authorization = page.getByRole('region', { name: 'Authorization' });
  const source = authorization.locator('code');
  const starter = (await source.textContent())!;
  expect(starter).toMatch(/^export function rulesFor\(user\)/);
  const edited = starter.replace('  return build();', '  // Keep the saved edit.\n  return build();');
  const saved = await request(page, '/ability', {
    method: 'PUT', body: { source: edited.replace('export function rulesFor', 'function abac') },
  });
  expect(saved.status).toBe(200);

  await page.reload();
  await expect(authorization.getByRole('button', { name: 'Restore default' })).toBeVisible();
  await expect(source).toHaveText(edited);
  await authorization.getByRole('button', { name: 'Edit ability' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit ability' });
  await expect(dialog.getByRole('textbox', { name: 'Ability definition' })).toContainText('export function rulesFor(user)');
  await expect(dialog.getByRole('button', { name: 'Save & apply' })).toBeDisabled();
});

test('applies an edited Claims rule with its TypeScript builder generic', async ({ page }) => {
  await start(page, '/?scenario=claims');
  const authorization = page.getByRole('region', { name: 'Authorization' });
  const source = authorization.locator('code');
  await expect(source).toContainText('export function rulesFor(user)');
  await expect(source).toContainText('new AbilityBuilder<Ability<string>>(Ability)');
  const draft = (await source.textContent())!
    .replace('{ can, build }', '{ can, cannot, build }')
    .replace('  return build();', "  cannot('update:project');\n  return build();");

  await authorization.getByRole('button', { name: 'Edit ability' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit ability' });
  await dialog.getByRole('textbox', { name: 'Ability definition' }).fill(draft);
  await dialog.getByRole('button', { name: 'Save & apply' }).click();

  await expect(authorization.getByRole('status')).toContainText('Ability applied');
  const atlas = page.getByRole('row').filter({ hasText: 'Atlas API' });
  await expect(atlas.getByRole('button', { name: /Edit/ })).toBeDisabled();
  const result = await request(page, '/projects/atlas', {
    scenario: 'claims', method: 'PATCH', body: { name: 'Denied update' },
  });
  expect(result.status).toBe(403);
});

test('honors reduced motion when switching scenarios', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page);
  const scenarios = page.getByRole('region', { name: 'Authorization scenarios' });
  const description = scenarios.locator('.scenario-info');
  await scenarios.getByRole('button', { name: 'RBAC', exact: true }).click();
  await expect(scenarios.getByRole('button', { name: 'RBAC', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await description.evaluate(panel => panel.getAnimations({ subtree: true }).length)).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const emitted = await scenarios.getByRole('button', { name: 'ABAC', exact: true }).evaluate(button => new Promise<boolean>(resolve => {
    const description = button.closest('.scenario')?.querySelector('.scenario-info');
    const timeout = setTimeout(() => resolve(false), 1000);
    description?.addEventListener('animationstart', () => {
      clearTimeout(timeout);
      resolve(true);
    }, { once: true });
    if (button instanceof HTMLButtonElement) button.click();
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
  await page.getByRole('button', { name: 'Platform', exact: true }).click();
  const deleteWorkspace = page.getByRole('button', { name: 'Delete workspace', exact: true });
  await deleteWorkspace.click();
  const deletion = page.getByRole('dialog', { name: 'Delete Platform?' });
  await deletion.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(deletion.getByRole('alert')).toContainText('The workspace still contains projects.');
  await deletion.getByRole('button', { name: 'Cancel' }).click();
  await expect(deleteWorkspace).toBeFocused();
});

test('navigates authorized workspaces and filters projects through SQLite', async ({ page }) => {
  await start(page);
  const app = page.getByRole('region', { name: 'Application' });
  const nav = app.getByRole('navigation', { name: 'Workspaces' });
  const allProjects = nav.getByRole('button', { name: 'All projects', exact: true });
  const platform = nav.getByRole('button', { name: 'Platform', exact: true });
  const design = nav.getByRole('button', { name: 'Design', exact: true });
  const atlas = app.getByRole('row').filter({ hasText: 'Atlas API' });
  await expect(nav.getByRole('button')).toHaveCount(1);
  await expect(allProjects).toHaveAttribute('aria-current', 'true');
  await expect(atlas).toContainText('Restricted workspace');
  await expect(atlas).not.toContainText(/platform/i);
  await expect(atlas.getByRole('button', { name: /Delete project.*No matching rule/ })).toBeDisabled();

  await page.getByLabel('Current user').selectOption('eli');
  await expect(platform).toHaveAccessibleDescription('2 visible projects');
  await expect(atlas).toContainText('Platform');
  await expect(app.getByRole('row').filter({ hasText: 'Design System' })).toContainText('Design');
  await platform.click();
  await expect(platform).toHaveAttribute('aria-current', 'true');
  await expect(app.getByRole('heading', { name: 'Platform', exact: true })).toBeVisible();
  await expect(atlas.getByRole('button', { name: 'Atlas API', exact: true })).toBeVisible();
  await expect(app.getByRole('button', { name: 'Design System', exact: true })).toHaveCount(0);

  const filter = page.getByRole('button', { name: /GET \/projects\?workspaceId=platform 200/ });
  await filter.click();
  await expect(page.locator('.execution-trace')).toContainText('workspaceId = ?');
  await expect(page.locator('.execution-trace')).toContainText('"platform"');
  expect(JSON.parse((await request(page, '/projects?workspaceId=orbit', { identity: 'eli' })).text)).toEqual([]);
  expect((await request(page, '/projects?workspaceId=')).status).toBe(400);

  const authorization = page.getByRole('region', { name: 'Authorization' });
  await expect(authorization.getByText('Resource attributes · Platform', { exact: true })).toBeVisible();
  await app.getByRole('button', { name: 'Beacon Dashboard', exact: true }).click();
  await expect(authorization.getByText('Resource attributes · Beacon Dashboard', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Edit workspace' });
  await rename.getByLabel('Name', { exact: true }).fill('Core Platform');
  await rename.getByRole('button', { name: 'Save' }).click();
  await expect(app.getByRole('heading', { name: 'Core Platform', exact: true })).toBeVisible();
  await expect(atlas).toBeVisible();

  await app.getByRole('button', { name: 'New workspace', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'New workspace' });
  await workspace.getByLabel('Name', { exact: true }).fill('Empty workspace');
  await workspace.getByRole('button', { name: 'Save' }).click();
  await nav.getByRole('button', { name: 'Empty workspace', exact: true }).click();
  await expect(app).toContainText('No projects visible to this identity.');

  const original = (await authorization.locator('code').textContent())!;
  await authorization.getByRole('button', { name: 'Edit ability' }).click();
  const policy = page.getByRole('dialog', { name: 'Edit ability' });
  await policy.getByRole('textbox', { name: 'Ability definition' }).fill(original.replace('  return build();',
    "  can('create', 'Project', { tenantId: user.tenantId });\n  return build();"));
  await policy.getByRole('button', { name: 'Save & apply' }).click();
  await app.getByRole('button', { name: 'New project', exact: true }).click();
  const project = page.getByRole('dialog', { name: 'New project' });
  await project.getByLabel('Name', { exact: true }).fill('A new project');
  await expect(project.getByRole('combobox', { name: 'Workspace', exact: true }).locator('option:checked')).toHaveText('Empty workspace');
  await project.getByRole('button', { name: 'Save' }).click();
  await expect(app.getByRole('button', { name: 'A new project' })).toBeVisible();

  await page.getByLabel('Current user').selectOption('noah');
  await expect(app.getByRole('button', { name: 'Orbit Launch', exact: true })).toBeVisible();
  await expect(allProjects).toHaveAttribute('aria-current', 'true');
  await expect(design).toHaveCount(0);
  await expect(app.getByRole('button', { name: 'A new project' })).toHaveCount(0);
});

test('uses a workspace selector in a narrow Application panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await page.getByLabel('Current user').selectOption('eli');
  const app = page.getByRole('region', { name: 'Application' });
  await expect(app.getByRole('navigation')).toBeHidden();
  const selector = app.getByRole('combobox', { name: 'Workspace', exact: true });
  await selector.selectOption({ label: 'Design' });
  await expect(app.getByRole('heading', { name: 'Design', exact: true })).toBeVisible();
  await expect(app.getByRole('button', { name: 'Design System', exact: true })).toBeVisible();
  await expect(app.getByRole('button', { name: 'Atlas API', exact: true })).toHaveCount(0);
  await Promise.all([
    page.waitForRequest(request => request.method() === 'GET' && request.url().endsWith('/api/casl-playground/projects')),
    selector.selectOption({ label: 'All projects' }),
  ]);
  await expect(app.getByRole('button', { name: 'Atlas API', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(page.getByRole('button', { name: /GET \/projects\?workspaceId=design 200/ })).toBeVisible();
});
