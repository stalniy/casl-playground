import { expect, test, type Locator, type Page } from '@playwright/test';
import initSqlJs from 'sql.js';
import { defaultConfig } from '../../src/app/use-case/defaults';
import { ormNames, type Orm, type UseCase, type UseCaseConfig } from '../../src/app/use-case/types';
import type { HttpTrace } from '../../src/runtime/protocol';

const base = '/api/casl-playground/use-cases';
const composite = `const Entry = sqliteTable('entries', {
  groupId: integer('group_id').notNull(),
  entryId: integer('entry_id').notNull(),
  title: text().notNull(),
  note: text(),
  slug: text().generatedAlwaysAs(() => sql\`lower(title)\`),
}, t => [primaryKey({ columns: [t.groupId, t.entryId] })]);
const titleView = sqliteView('titles', { name: text() }).as(sql\`SELECT title FROM entries\`);
export { Entry, titleView as Titles };`;

const pairDeclarations: Record<Orm, string> = {
  drizzle: `export const Pair = sqliteTable('pairs', {
    left: integer().notNull(), right: integer().notNull(), note: text(),
  }, t => [primaryKey({ columns: [t.left, t.right] })]);`,
  typeorm: `export const Pair = new EntitySchema({
    name: 'Pair', tableName: 'pairs', columns: {
      left: { type: 'integer', primary: true }, right: { type: 'integer', primary: true },
      note: { type: 'text', nullable: true },
    },
  });`,
  mikro: `export const Pair = new EntitySchema({
    name: 'Pair', tableName: 'pairs', properties: {
      left: { type: 'integer', primary: true }, right: { type: 'integer', primary: true },
      note: { type: 'text', nullable: true },
    },
  });`,
  sequelize: `export const Pair = sequelize.define('Pair', {
    left: { type: DataTypes.INTEGER, primaryKey: true }, right: { type: DataTypes.INTEGER, primaryKey: true },
    note: { type: DataTypes.TEXT, allowNull: true },
  }, { tableName: 'pairs', timestamps: false });`,
  objection: `export class Pair extends Model {
    static tableName = 'pairs';
    static idColumn = ['left', 'right'];
  }`,
};

function withCompositeModel(orm: Orm): UseCaseConfig {
  const config = defaultConfig(orm);
  config.source += '\n\n' + pairDeclarations[orm];
  if (orm === 'objection') {
    config.source = config.source.replace('migration = `', `migration = \`
CREATE TABLE pairs ("left" INTEGER NOT NULL, "right" INTEGER NOT NULL, note TEXT, PRIMARY KEY ("left", "right"));
`);
  }
  return config;
}

function rulesFor(editor: string, reader = '') {
  return `export function rulesFor(user: User) {
  const { can, cannot, build } = new AbilityBuilder(createMongoAbility);
  if (user.id === "alice") { ${editor} }
  if (user.id === "maya") { ${reader} }
  return build();
}`;
}

async function replaceCode(editor: Locator, source: string) {
  await editor.press('Control+A');
  await editor.evaluate((input, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, source);
}

const policySource = (page: Page) => page.locator('casl-ability-editor .view-lines');
const suggestions = (page: Page) => page.getByRole('listbox', { name: 'Suggest' });
const subjectCompletionSource = `export function rulesFor(user: User) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  can("read", "Wor");}`;

async function start(page: Page) {
  await page.goto('/');
  await expect(page.getByText('Service Worker active')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'CASL policy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New use case' })).toBeEnabled();
  await page.evaluate(() => {
    const traces: HttpTrace[] = [];
    Object.assign(window, { generatedTraces: traces });
    navigator.serviceWorker.addEventListener('message', event => traces.push(event.data.trace));
  });
}

async function request<T>(page: Page, method: string, path: string, body?: unknown, identity = 'alice') {
  return page.evaluate(async ({ method, path, body, identity, base }) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        'x-playground-session': 'standalone', 'x-playground-scenario': 'use-cases',
        'x-playground-identity': identity, 'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (response.status === 204 ? null : await response.json()) as T };
  }, { method, path, body, identity, base });
}

async function apply(page: Page, config: UseCaseConfig, id: string = crypto.randomUUID(), options = {}) {
  const result = await request<UseCase>(page, 'PUT', `/${id}`, { config, ...options });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return result.body;
}

function record(model: string, id: Record<string, unknown> | number) {
  return `/records/${model}/${encodeURIComponent(JSON.stringify(id))}`;
}

test('ReBAC membership edits change project update access in both approaches', async ({ page }) => {
  await page.goto('/?scenario=rebac');
  await expect(page.getByRole('combobox', { name: 'ACL type' })).toHaveValue('rebac');
  const approach = page.getByRole('combobox', { name: 'Relationship approach' });
  await expect(approach).toHaveValue('denormalized');
  await page.getByRole('combobox', { name: 'Model' }).selectOption('Project');
  const identity = page.getByRole('combobox', { name: 'Acting identity' });
  const atlas = page.getByRole('row').filter({ hasText: 'Atlas API' });
  await identity.selectOption('maya');
  await expect(atlas.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
  await identity.selectOption('eli');
  await atlas.getByRole('combobox', { name: 'Add manager to Atlas API' }).selectOption('maya');
  await expect(atlas).toContainText('Maya Patel');
  await identity.selectOption('maya');
  await expect(atlas.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();
  await approach.selectOption('sql');
  await expect(approach).toHaveValue('sql');
  await expect(atlas.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Relationship approach' })).toHaveValue('sql');
  await page.getByRole('combobox', { name: 'Model' }).selectOption('Project');
  await identity.selectOption('eli');
  await atlas.getByRole('button', { name: 'Remove maya' }).click();
  await identity.selectOption('maya');
  await expect(atlas.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
});

for (const orm of Object.keys(ormNames) as Orm[]) {
  test(`${ormNames[orm]} applies its native schema and runs seeded CRUD with bound authorization predicates`, async ({ page }) => {
    await start(page);
    const active = await apply(page, withCompositeModel(orm));
    expect(active.warnings).toEqual([]);
    const project = active.models.find(model => model.name === 'Project')!;
    const relation = project.relations[0];
    const path = `/${active.id}/records/Project`;
    const seed = JSON.parse(defaultConfig(orm).seed.source);
    expect((await request(page, 'GET', `/${active.id}/records/Workspace`)).body).toEqual(seed.Workspace);
    expect((await request(page, 'GET', path)).body).toEqual(seed.Project);
    const policy = rulesFor('can("manage", "all");', `
      can("read", "Project", { ${JSON.stringify(relation.fields[0])}: 1 });
      can("read", "Workspace");
    `);
    expect((await request(page, 'PUT', `/${active.id}/policy`, { source: policy })).status).toBe(200);
    const list = await request<{ id: number }[]>(page, 'GET', path, undefined, 'maya');
    expect(list.body).toHaveLength(1);
    expect((await request(page, 'GET', `/${active.id}${record('Project', 2)}`, undefined, 'maya')).status).toBe(404);
    const input = { name: 'Through the ORM', $relations: { [relation.name]: { connect: { id: 1 } } } };
    expect((await request(page, 'POST', path, input, 'maya')).status).toBe(403);
    const created = await request<{ id: number }>(page, 'POST', path, input);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const item = `/${active.id}${record('Project', created.body.id)}`;
    expect((await request(page, 'GET', item)).body).toMatchObject({ name: input.name, [relation.fields[0]]: 1 });
    expect((await request(page, 'PATCH', item, { name: 'Edited' })).body).toMatchObject({ name: 'Edited' });
    expect((await request(page, 'DELETE', item)).status).toBe(204);
    expect((await request(page, 'GET', item)).status).toBe(404);

    const pair = active.models.find(model => model.name === 'Pair')!;
    expect(pair.key).toEqual(['left', 'right']);
    expect(pair.fields.find(field => field.name === 'note')?.nullable).toBe(true);
    const pairs = `/${active.id}/records/Pair`;
    expect((await request(page, 'POST', pairs, { left: 1, right: 2, note: null })).status).toBe(201);
    const pairItem = `/${active.id}${record('Pair', { left: 1, right: 2 })}`;
    expect((await request(page, 'PATCH', pairItem, { note: 'Changed' })).body)
      .toEqual({ left: 1, right: 2, note: 'Changed' });
    expect((await request(page, 'DELETE', pairItem)).status).toBe(204);
    expect((await request(page, 'GET', `/${active.id}${record('Pair', { left: 1, right: 1 })}`)).status).toBe(200);
    await expect.poll(() => page.evaluate(() => {
      const traces = (window as unknown as { generatedTraces: HttpTrace[] }).generatedTraces;
      return traces.some(trace => trace.identity === 'maya' && trace.method === 'GET'
        && trace.sql.some(statement => /workspace_id.* = /i.test(statement.sql) && statement.params.includes(1)));
    })).toBe(true);
  });
}

test('schema changes and invalid seeds leave the saved case intact, and composite keys address exact records', async ({ page }) => {
  await start(page);
  const config = {
    ...defaultConfig(), source: composite,
    seed: { mode: 'manual' as const, source: JSON.stringify({ Entry: [
      { groupId: 1, entryId: 1, title: 'First' }, { groupId: 1, entryId: 2, title: 'Second' },
    ] }) },
  };
  const active = await apply(page, config);
  const path = `/${active.id}`;
  expect((await request(page, 'GET', path + '/records/Titles')).body).toEqual([{ title: 'First' }, { title: 'Second' }]);
  expect((await request(page, 'POST', path + '/records/Titles', { title: 'No' })).status).toBe(405);
  const first = path + record('Entry', { groupId: 1, entryId: 1 });
  const second = path + record('Entry', { groupId: 1, entryId: 2 });
  expect((await request(page, 'PATCH', second, { title: 'Changed' })).body).toMatchObject({ slug: 'changed' });
  expect((await request(page, 'GET', first)).body).toMatchObject({ title: 'First' });
  const invalidSeeds = [
    { source: 'export { Missing };', seed: config.seed, error: "Export 'Missing' is not defined" },
    { source: config.source, seed: { mode: 'manual', source: '{"Entry":[{"groupId":1,"entryId":2}]}' }, error: 'Entry.title' },
    { source: config.source, seed: { mode: 'manual', source: '{"Entry":[{"groupId":1,"entryId":2,"title":"A"},{"groupId":1,"entryId":2,"title":"B"}]}' }, error: 'Entry record 2' },
    { source: config.source, seed: { mode: 'manual', source: '{"Titles":[{"title":"View"}]}' }, error: 'Cannot seed Titles' },
  ];
  for (const { source, seed, error } of invalidSeeds) {
    const invalid = await request<{ error: string }>(page, 'PUT', path, {
      config: { ...config, source, seed }, revision: active.revision, confirmed: true,
    });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error).toContain(error);
    expect((await request(page, 'GET', second)).body).toMatchObject({ title: 'Changed' });
  }
  expect((await request(page, 'PUT', path, { config: defaultConfig(), revision: active.revision })).status).toBe(409);
  expect((await request(page, 'PUT', path, { config: defaultConfig(), revision: active.revision, confirmed: true })).body)
    .toMatchObject({ error: expect.stringContaining('Unknown model Entry') });
  expect((await request(page, 'DELETE', second)).status).toBe(204);
  expect((await request(page, 'GET', first)).status).toBe(200);
  expect((await request(page, 'GET', second)).status).toBe(404);
});

test('a schema with only a readable view activates and explains why record actions are unavailable', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'New use case' }).click();
  await page.getByRole('button', { name: 'Schema & seeds', exact: true }).click();
  await replaceCode(page.getByRole('textbox', { name: 'Schema source' }),
    `export const Summary = sqliteView('summary', { title: text() }).as(sql\`SELECT 'Visible' AS title\`);`);
  await page.getByRole('button', { name: 'Save and apply' }).click();
  await page.getByRole('button', { name: 'Apply schema' }).click();
  await expect(page.getByRole('cell', { name: 'Visible' })).toBeVisible();
  await expect(page.getByText('This SQLite view is read-only in the generated app.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create Summary' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View', exact: true })).toHaveCount(0);
});

test('record UI assigns existing and inline relations, and captured requests replay separately with current policy', async ({ page }) => {
  await start(page);
  await expect(page.getByRole('button', { name: 'Create Workspace' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Model', exact: true }).selectOption('Project');

  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Create Project' }).click();
  await dialog.getByRole('textbox', { name: /^name\b/ }).fill('Existing workspace assignment');
  await dialog.getByRole('combobox', { name: 'Workspace', exact: true }).selectOption('[2]');
  await dialog.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('cell', { name: 'Existing workspace assignment' })).toBeVisible();
  const projectRow = page.getByRole('row').filter({ hasText: 'Existing workspace assignment' });
  await expect(projectRow.locator('button svg')).toHaveCount(3);
  await projectRow.getByRole('button', { name: 'View', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Project details' });
  await expect(detail.locator('dd').last()).toHaveText('2');
  await detail.getByRole('button', { name: 'Close', exact: true }).click();
  await projectRow.getByRole('button', { name: 'Edit', exact: true }).click();
  await dialog.getByRole('textbox', { name: /^name\b/ }).fill('Edited workspace assignment');
  const workspace = dialog.getByRole('combobox', { name: 'Workspace', exact: true });
  await expect(workspace).toHaveValue('[2]');
  await workspace.selectOption('[3]');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const updated = page.getByRole('row').filter({ hasText: 'Edited workspace assignment' });
  await updated.getByRole('button', { name: 'name 3', exact: true }).click();
  const relatedDetails = page.getByRole('dialog', { name: 'Workspace details' });
  await expect(relatedDetails.locator('dd')).toHaveText(['3', 'name 3', 'tenant-1']);
  await relatedDetails.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: /^name\b/ })).toHaveValue('name 3');
  await dialog.getByRole('textbox', { name: /^name\b/ }).fill('Renamed workspace');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(updated.getByRole('button', { name: 'Renamed workspace' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Model', exact: true })).toHaveValue('Project');

  await page.getByRole('button', { name: 'Create Project' }).click();
  await dialog.getByRole('textbox', { name: /^name\b/ }).fill('Inline workspace assignment');
  await dialog.getByRole('combobox', { name: 'Workspace', exact: true }).selectOption('create');
  await dialog.getByRole('group', { name: 'New Workspace' }).getByLabel('name').fill('New related workspace');
  await dialog.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('cell', { name: 'Inline workspace assignment' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'CASL · Related record' })).toBeVisible();
  await page.getByRole('button', { name: 'Replay' }).click();
  await dialog.getByRole('combobox', { name: 'Send as', exact: true }).selectOption('maya');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText(/POST .* · HTTP 403/)).toBeVisible();
  await expect(page.getByRole('button', { name: /POST .*Project.*201/ })).toHaveCount(2);
  const denied = page.getByRole('button', { name: /POST .*Project.*403/ });
  await expect(denied).toHaveCount(1);
  await denied.click();
  await page.getByRole('button', { name: 'Replay' }).click();
  await dialog.getByRole('combobox', { name: 'Send as', exact: true }).selectOption('alice');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText(/POST .* · HTTP 201/)).toBeVisible();
  await expect(denied).toBeVisible();

  await page.getByRole('row').filter({ hasText: 'Edited workspace assignment' })
    .getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete record' }).click();
  await expect(page.getByRole('cell', { name: 'Edited workspace assignment' })).toHaveCount(0);
  await page.getByLabel('Acting identity').selectOption('maya');
  await expect(page.getByRole('button', { name: 'Create Project' })).toBeDisabled();
  const readerRow = page.getByRole('row').filter({ hasText: 'Inline workspace assignment' }).first();
  await expect(readerRow.getByRole('button', { name: 'View', exact: true })).toBeEnabled();
  await expect(readerRow.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
  await expect(readerRow.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Schema & seeds' }).click();
  await page.getByRole('button', { name: 'Save and apply' }).click();
  await expect(dialog).toContainText('rebuilds this database from the selected seeds');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('cell', { name: 'Inline workspace assignment' }).first()).toBeVisible();

  const activeId = await page.getByRole('combobox', { name: 'Saved use case' }).inputValue();
  const active = (await request<UseCase>(page, 'GET', `/${activeId}`)).body;
  const replacement = await apply(page, {
    ...defaultConfig(), source: composite, seed: { mode: 'manual', source: '{}' },
  }, activeId, { confirmed: true, revision: active.revision, defaultPolicy: true });
  expect(replacement.models.map(model => model.name)).toEqual(['Entry', 'Titles', 'User']);
  const captured = page.getByRole('button', { name: /POST .*Project.*201/ }).first();
  await captured.click();
  await page.getByRole('button', { name: 'Replay' }).click();
  await dialog.getByRole('combobox', { name: 'Send as', exact: true }).selectOption('alice');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText(/POST .* · HTTP 404/)).toBeVisible();
  await expect(page.getByText('Unknown model Project in the active schema.', { exact: false })).toBeVisible();
  await expect(captured).toBeVisible();
});

test('use cases share the example identities and grant writes by user ID', async ({ page }) => {
  await start(page);

  const identity = page.getByRole('combobox', { name: 'Acting identity' });
  await expect(identity.getByRole('option')).toHaveText([
    'Alice Morgan (manager)', 'Noah Kim (manager)', 'Maya Patel (viewer)', 'Eli Brooks (admin)',
  ]);
  const create = page.getByRole('button', { name: 'Create Workspace' });
  await expect(create).toBeEnabled();
  for (const id of ['noah', 'maya', 'eli']) {
    await identity.selectOption(id);
    await expect(create).toBeDisabled();
    await expect(page.getByRole('cell', { name: 'name 1' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Compose request' }).click();
  const composer = page.getByRole('dialog').getByRole('combobox', { name: 'Send as' });
  await expect(composer.getByRole('option')).toHaveText([
    'Alice Morgan (manager)', 'Noah Kim (manager)', 'Maya Patel (viewer)', 'Eli Brooks (admin)',
  ]);
});

test('relationship cells show readable labels, fall back to identifiers, and respect identity changes', async ({ page }) => {
  await start(page);
  const activeId = await page.getByLabel('Saved use case').inputValue();
  const current = (await request<UseCase>(page, 'GET', `/${activeId}`)).body;
  const summary = 'A summary long enough to be truncated in the relationship cell';
  const source = `export const Target = sqliteTable('targets', {
  id: integer().primaryKey(), name: text(), title: text(), summary: text(), description: text(),
});
export const Child = sqliteTable('children', {
  id: integer().primaryKey(), targetId: integer().references(() => Target.id),
});`;
  await apply(page, {
    ...defaultConfig(), source,
    seed: { mode: 'manual', source: JSON.stringify({
      Target: [
        { id: 1, name: 'Named', title: 'Ignored title' },
        { id: 2, name: '', title: 'A title', summary: 'Ignored summary' },
        { id: 3, summary },
        { id: 4, description: 'A description' },
        { id: 5 },
      ],
      Child: [1, 2, 3, 4, 5].map(id => ({ id, targetId: id })),
    }) },
  }, activeId, { confirmed: true, revision: current.revision, policy: rulesFor(
    'can("manage", "all");', 'can("read", "Child"); can("read", "Target", { id: 1 });',
  ) });
  await page.reload();
  await page.getByRole('combobox', { name: 'Model', exact: true }).selectOption('Child');
  const table = page.getByRole('table');
  for (const label of ['Named', 'A title', summary, 'A description', '5']) {
    await expect(table.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  const summaryButton = table.getByRole('button', { name: summary, exact: true });
  await expect(summaryButton).toHaveAttribute('title', summary);
  expect(await summaryButton.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  await table.getByRole('button', { name: '5', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Target details' }).locator('dd').first()).toHaveText('5');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await page.getByLabel('Acting identity').selectOption('maya');
  await expect(table.getByRole('button', { name: 'Named', exact: true })).toBeVisible();
  await expect(table.getByRole('button', { name: 'A title', exact: true })).toHaveCount(0);
  await expect(table.getByRole('row').nth(2).getByRole('cell').nth(1)).toHaveText('2');
});

test('default seed JSON is visible and can be edited and applied', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'New use case' }).click();
  await page.getByRole('button', { name: 'Schema & seeds', exact: true }).click();
  const seeds = page.getByRole('textbox', { name: 'Seed JSON by model' });
  const seedMode = page.getByRole('combobox', { name: 'Seed records' });
  await expect(seeds).toHaveValue(defaultConfig().seed.source);
  await expect(seeds).toHaveAttribute('readonly', '');

  await page.getByRole('combobox', { name: 'ORM' }).selectOption('objection');
  await seedMode.selectOption('manual');
  const draft = JSON.parse(await seeds.inputValue());
  expect(draft.Project[0]).toMatchObject({ workspace_id: 1 });
  draft.Project[0].name = 'My seeded project';
  const edited = JSON.stringify(draft, null, 2);
  await seeds.fill(edited);

  await seedMode.selectOption('generated');
  await expect(seeds).toHaveValue(defaultConfig('objection').seed.source);
  await seedMode.selectOption('manual');
  await expect(seeds).toHaveValue(edited);
  await page.getByRole('button', { name: 'Save and apply' }).click();
  await page.getByRole('button', { name: 'Apply schema' }).click();
  await page.getByRole('combobox', { name: 'Model' }).selectOption('Project');
  await expect(page.getByRole('cell', { name: 'My seeded project' })).toBeVisible();
  const savedCase = await page.getByRole('combobox', { name: 'Saved use case' }).inputValue();
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Saved use case' })).toHaveValue(savedCase);
  await expect(page.getByRole('button', { name: 'New use case' })).toBeEnabled();
  await page.getByRole('button', { name: 'Schema & seeds', exact: true }).click();
  await expect(seeds).toHaveValue(edited);
});

test('applied policy and schema confirmations are temporary and do not shift the workspace', async ({ page }) => {
  await start(page);
  const app = page.getByRole('region', { name: 'Application' });
  const workspaceY = () => app.evaluate(element => element.getBoundingClientRect().top + window.scrollY);
  const initialY = await workspaceY();
  const status = page.locator('.case-status');

  await page.getByRole('button', { name: 'Apply policy' }).click();
  await expect(status).toHaveText('Policy applied.');
  expect(await workspaceY()).toBe(initialY);

  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Apply policy' }).click();
  await expect(status).toHaveText('Policy applied.');
  await page.waitForTimeout(2500);
  await expect(status).toHaveText('Policy applied.');
  await expect(status).toBeEmpty({ timeout: 4000 });

  await page.getByRole('button', { name: 'Schema & seeds', exact: true }).click();
  await page.getByRole('button', { name: 'Save and apply' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Rebuild database' }).click();
  await expect(status).toHaveText('Use case saved and applied.');
  expect(await workspaceY()).toBe(initialY);
  await expect(status).toBeEmpty({ timeout: 7000 });
});

test('schema and policy tabs keep the application visible and provide code completions', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32' }));
  await start(page);
  const app = page.getByRole('region', { name: 'Application' });
  const tabs = page.getByRole('navigation', { name: 'Use case tools' });
  await expect(tabs.getByRole('button')).toHaveText(['Policy', 'Schema & seeds']);
  await expect(tabs.getByRole('button', { name: 'Policy' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('navigation', { name: 'Scenarios', exact: true })).toHaveCount(0);
  const inspector = page.getByRole('region', { name: 'Request inspector' });
  await expect(inspector).toBeVisible();
  await expect(app.getByRole('cell', { name: 'name 1' })).toBeVisible();
  await tabs.getByRole('button', { name: 'Schema & seeds', exact: true }).click();
  const schema = page.getByRole('textbox', { name: 'Schema source' });
  await replaceCode(schema, 'sqliteT');
  await schema.press('End');
  await schema.press('Control+Space');
  await expect(suggestions(page).getByRole('listitem', { name: /^sqliteTable,/ })).toBeVisible();
  await schema.press('Escape');
  await replaceCode(schema, 'const column = integer().notNull();\ncolumn.pri');
  await schema.press('Control+Space');
  await expect(suggestions(page).getByRole('listitem', { name: /^primaryKey,/ })).toBeVisible();
  await schema.press('Escape');
  await page.getByRole('button', { name: 'Load default schema' }).click();
  await expect(app.getByRole('cell', { name: 'name 1' })).toBeVisible();
  await tabs.getByRole('button', { name: 'Policy' }).click();
  await expect(app.getByRole('cell', { name: 'name 1' })).toBeVisible();
  const settings = page.getByRole('region', { name: 'Policy' });
  await expect(inspector).toBeVisible();
  const [appBox, settingsBox, inspectorBox] = await Promise.all([
    app.boundingBox(), settings.boundingBox(), inspector.boundingBox(),
  ]);
  expect(settingsBox!.x).toBeGreaterThan(appBox!.x + appBox!.width);
  expect(inspectorBox!.y).toBeGreaterThan(Math.max(
    appBox!.y + appBox!.height, settingsBox!.y + settingsBox!.height,
  ));

  const editor = page.getByRole('textbox', { name: 'CASL policy' });
  await expect(policySource(page)).toContainText('export function rulesFor(user: User)');
  await replaceCode(editor, subjectCompletionSource);
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) await editor.press(key);
  await editor.press('Control+Space');
  await expect(suggestions(page).getByRole('listitem', { name: /Workspace/ })).toBeVisible();
  await editor.press('Escape');
  await replaceCode(editor, `export function rulesFor(user: User) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  can("read", "Project", { arch });}`);
  for (let i = 0; i < ' });}'.length; i++) await editor.press('ArrowLeft');
  await editor.press('Control+Space');
  await expect(suggestions(page).getByRole('listitem', { name: /^archived,/ })).toBeVisible();
  await editor.press('Escape');
  await replaceCode(editor, 'export function rulesFor(user: User) { user.ten }');
  await editor.press('ArrowLeft');
  await editor.press('ArrowLeft');
  await editor.press('Control+Space');
  await expect(suggestions(page).getByRole('listitem', { name: /^tenantId,/ })).toBeVisible();
  await editor.press('Escape');

  const source = rulesFor('can("manage", "all");', 'can("read", "Workspace", { id: 2 });');
  await replaceCode(editor, source);
  await page.getByRole('button', { name: 'Apply policy' }).click();
  await expect(page.getByText('Policy applied.')).toBeVisible();
  await app.getByRole('combobox', { name: 'Acting identity' }).selectOption('maya');
  await expect(app.getByRole('cell', { name: 'name 2' })).toBeVisible();
  await expect(app.getByRole('cell', { name: 'name 1' })).toHaveCount(0);

  await replaceCode(editor, rulesFor('can("read", "Missing");'));
  await page.getByRole('button', { name: 'Apply policy' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Unknown model Missing' })).toBeVisible();
  await expect(app.getByRole('cell', { name: 'name 2' })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 900 });
  const [mobileSettings, mobileInspector] = await Promise.all([settings.boundingBox(), inspector.boundingBox()]);
  expect(mobileInspector!.y).toBeGreaterThan(mobileSettings!.y + mobileSettings!.height);
});

test('users can be added from the acting identity control with predefined roles', async ({ page }) => {
  await start(page);

  await page.getByRole('button', { name: 'Add user' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a user' });
  const role = dialog.getByRole('combobox', { name: 'Role' });
  await expect(role.locator('option')).toHaveText(['viewer', 'manager', 'admin']);
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Jordan Lee');
  await role.selectOption('manager');
  await dialog.getByRole('combobox', { name: 'Tenant' }).selectOption('tenant-2');
  await dialog.getByRole('button', { name: 'Add user' }).click();

  const identity = page.getByRole('combobox', { name: 'Acting identity' });
  await expect(page.getByText('Jordan Lee added. Acting as Jordan Lee.')).toBeVisible();
  await expect(identity.locator('option')).toHaveCount(5);
  await expect(identity.locator('option:checked')).toHaveText('Jordan Lee (manager)');
  await expect(page.getByRole('cell', { name: 'name 1' })).toBeVisible();

  await page.getByRole('button', { name: 'Compose request' }).click();
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Send as' })
    .getByRole('option', { name: 'Jordan Lee (manager)' })).toBeAttached();
});

test('typed policies expose User, apply, and persist', async ({ page }) => {
  await start(page);
  const editor = page.getByRole('textbox', { name: 'CASL policy' });
  const source = `type WorkspaceId = number;
export function rulesFor(user: User) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  const id: WorkspaceId = 2 as WorkspaceId;
  if (user.role === 'viewer') {
    can('read', 'Workspace', { id });
  }
  return build();
}`;
  await replaceCode(editor, source.replace("user.role === 'viewer'", 'user.missing === true'));
  await expect(page.locator('casl-ability-editor .squiggly-error').first()).toBeVisible();
  await replaceCode(editor, source);
  await expect(page.locator('casl-ability-editor .squiggly-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Apply policy' }).click();
  await expect(page.getByText('Policy applied.')).toBeVisible();
  await page.getByRole('combobox', { name: 'Acting identity' }).selectOption('maya');
  await expect(page.getByRole('region', { name: 'Application' }).getByRole('cell', { name: 'name 2' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'CASL policy' })).toBeVisible();
  await expect(policySource(page)).toContainText('user: User');
});

test('policy editor completes CASL build options and shows their signature', async ({ page }) => {
  await start(page);
  const editor = page.getByRole('textbox', { name: 'CASL policy' });
  await replaceCode(editor, `export function rulesFor(user: User) {
  const { build } = new AbilityBuilder(createMongoAbility);
  return build({ anyA });
}`);
  for (let i = 0; i < ' });\n}'.length; i++) await editor.press('ArrowLeft');
  await expect(async () => {
    await editor.press('Control+Space');
    await expect(suggestions(page).getByRole('listitem', { name: /^anyAction,/ })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 5000 });
  await editor.press('Escape');
  for (let i = 0; i < '{ anyA'.length; i++) await editor.press('ArrowLeft');
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  await editor.press('Control+Shift+Space');
  const signature = page.locator('.parameter-hints-widget').filter({ hasText: 'AbilityOptionsOf' });
  await expect(signature).toBeVisible();
  await expect(signature).toHaveCSS('background-color', 'rgb(23, 29, 45)');
  await expect(signature).toHaveCSS('color', 'rgb(232, 236, 247)');
});

test('policy editor mounts before its type declarations finish loading', async ({ page }) => {
  let releaseTypes!: () => void;
  const typesHeld = new Promise<void>(resolve => { releaseTypes = resolve; });
  const policyTypes = /\/assets\/policy-[^/]+\.js$/;
  await page.route(policyTypes, async route => {
    await typesHeld;
    await route.continue();
  });

  try {
    const typesRequested = page.waitForRequest(request => policyTypes.test(new URL(request.url()).pathname));
    await page.goto('/');
    await typesRequested;
    await expect(page.getByRole('textbox', { name: 'CASL policy' })).toBeVisible();
  } finally {
    releaseTypes();
  }
});

test('policy editor shows a type hint when hovering over build', async ({ page }) => {
  await start(page);
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  const editor = page.getByRole('textbox', { name: 'CASL policy' });
  await replaceCode(editor, `export function rulesFor(user: User) {
  const { build } = new AbilityBuilder(createMongoAbility);
  build
}`);
  await policySource(page).getByText('build', { exact: true }).last().hover();
  const hover = page.getByRole('tooltip').filter({ hasText: 'const build' });
  await expect(hover).toBeVisible({ timeout: 3000 });
  await expect(hover).toContainText('call build() with no arguments');
  await expect(hover).toHaveCSS('background-color', 'rgb(23, 29, 45)');
  await expect(hover).toHaveCSS('color', 'rgb(232, 236, 247)');
  await expect(hover).toHaveCSS('opacity', '1');
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('light');
  await policySource(page).getByText('build', { exact: true }).last().hover();
  await expect(hover).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(hover).toHaveCSS('color', 'rgb(32, 40, 58)');
  await page.getByRole('button', { name: 'Apply policy' }).hover();
  await expect(hover).toBeHidden();
});

test('schema completions follow the selected ORM, including inferred members', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Schema & seeds', exact: true }).click();
  const schema = page.getByRole('textbox', { name: 'Schema source' });
  const orm = page.getByRole('combobox', { name: 'ORM' });
  const examples = [
    ['typeorm', "new EntitySchema({ name: 'Entry', columns: {} }).opt", /^options,/],
    ['mikro', "new EntitySchema({ name: 'Entry', properties: {} }).addPri", /^addPrimaryKey,/],
    ['sequelize', "sequelize.define('Entry', {}).findAl", /^findAll,/],
    ['objection', 'knex.schema.createTa', /^createTable,/],
  ] as const;
  for (const [name, source, member] of examples) {
    await orm.selectOption(name);
    await replaceCode(schema, source);
    await schema.press('Control+Space');
    await expect(suggestions(page).getByRole('listitem', { name: member })).toBeVisible();
    await schema.press('Escape');
  }
});

test('built-in User is suggested in every schema editor', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Schema & seeds', exact: true }).click();
  const schema = page.getByRole('textbox', { name: 'Schema source' });
  const orm = page.getByRole('combobox', { name: 'ORM' });
  for (const name of Object.keys(ormNames) as Orm[]) {
    await orm.selectOption(name);
    await replaceCode(schema, 'Us');
    await schema.press('Control+Space');
    await expect(suggestions(page).getByRole('listitem', { name: /^User,/ })).toBeVisible();
    await schema.press('Escape');
    if (name === 'drizzle') {
      await replaceCode(schema, 'User.');
      await schema.press('Control+Space');
      await expect(suggestions(page).getByRole('listitem', { name: /^id,/ })).toBeVisible();
      await schema.press('Escape');
    }
  }
});

test('macOS editors advertise Option+Esc and use it to open suggestions', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }));
  await start(page);

  const policy = page.getByRole('textbox', { name: 'CASL policy' });
  await replaceCode(policy, subjectCompletionSource);
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) await policy.press(key);
  await policy.press('Alt+Escape');
  await expect(suggestions(page).getByRole('listitem', { name: /Workspace/ })).toBeVisible();
  await expect(page.getByText('Press Option+Esc for suggestions.', { exact: false })).toBeVisible();

  await page.getByRole('button', { name: 'Schema & seeds', exact: true }).click();
  await expect(page.getByText('Press Option+Esc for suggestions.', { exact: false })).toBeVisible();
});

test('changing ACL type applies the preset immediately without rebuilding records', async ({ page }) => {
  await start(page);
  const acl = page.getByRole('combobox', { name: 'ACL type' });
  const app = page.getByRole('region', { name: 'Application' });
  const model = app.getByRole('combobox', { name: 'Model' });
  const projectRow = (id: string) => app.getByRole('row').filter({
    has: page.getByRole('cell', { name: id, exact: true }),
  });
  await expect(acl).toHaveValue('actions');
  await model.selectOption('Project');
  await expect(projectRow('2').getByRole('cell').nth(1)).toHaveText('name 2');
  await acl.selectOption('abac');
  await expect(page.getByRole('link', { name: /attribute-based conditions/i })).toBeVisible();
  await expect(policySource(page)).toContainText('"tenantId": user.tenantId');
  await expect(projectRow('2')).toHaveCount(0);
  await acl.selectOption('rebac');
  await expect(policySource(page)).toContainText('"tenantId": user.tenantId');
  await expect(policySource(page)).toContainText('$in');
  await expect(projectRow('3')).toHaveCount(0);
  await expect(projectRow('1').getByRole('cell').nth(1)).toHaveText('name 1');

  await acl.selectOption('claims');
  await expect(policySource(page)).toContainText('read:Project');
  await expect(projectRow('2').getByRole('cell').nth(1)).toHaveText('name 2');
  await app.getByRole('combobox', { name: 'Acting identity' }).selectOption('noah');
  await expect(app.getByRole('button', { name: 'Create Project' })).toBeDisabled();
  await acl.selectOption('rbac');
  await expect(policySource(page)).toContainText('user.role');
  await expect(app.getByRole('button', { name: 'Create Project' })).toBeEnabled();
  await page.reload();
  await expect(acl).toHaveValue('rbac');
});

test('related create rolls back both records on either denial and rejects unreadable existing records', async ({ page }) => {
  await start(page);
  const active = await apply(page, defaultConfig());
  const path = `/${active.id}/records`;
  const relation = active.models.find(model => model.name === 'Project')!.relations[0];
  const policyPath = `/${active.id}/policy`;
  const grant = 'can("manage", "all");';
  const reader = 'can("read", "all");';
  const initial = await request(page, 'GET', `${path}/Workspace`);
  for (const subject of ['Workspace', 'Project']) {
    const condition = subject === 'Workspace' ? { name: 'Denied related' } : { [`${relation.name}.name`]: 'Denied related' };
    const source = rulesFor(`${grant} cannot("create", ${JSON.stringify(subject)}, ${JSON.stringify(condition)});`, reader);
    expect((await request(page, 'PUT', policyPath, { source })).status).toBe(200);
    const denied = await request(page, 'POST', `${path}/Project`, {
      name: 'Both should roll back', $relations: { [relation.name]: { create: { name: 'Denied related' } } },
    });
    expect(denied.status, JSON.stringify(denied.body)).toBe(403);
    expect((await request(page, 'GET', `${path}/Workspace`)).body).toEqual(initial.body);
    expect((await request<unknown[]>(page, 'GET', `${path}/Project`)).body).toHaveLength(3);
  }
  const source = rulesFor(`${grant}
    cannot("read", "Workspace", { id: 2 });
    cannot("update", "Project", { name: "Forbidden" });
  `, reader);
  expect((await request(page, 'PUT', policyPath, { source })).status).toBe(200);
  expect((await request(page, 'POST', `${path}/Project`, { name: 'No', workspaceId: 2 })).status).toBe(403);
  const id = `/${active.id}${record('Project', 1)}`;
  expect((await request(page, 'PATCH', id, { workspaceId: 2 })).status).toBe(403);
  expect((await request(page, 'GET', id)).body).toMatchObject({ workspaceId: 1 });
  expect((await request(page, 'PATCH', id, { name: 'Forbidden' })).status).toBe(403);
  expect((await request(page, 'GET', id)).body).toMatchObject({ name: 'name 1' });
  expect((await request(page, 'DELETE', id, undefined, 'maya')).status).toBe(403);
  expect((await request(page, 'GET', id)).status).toBe(200);
});

test('SQLite export restores edited policy and data in a fresh context and rejects invalid imports', async ({ browser, page }) => {
  await start(page);
  const saved = await apply(page, defaultConfig('typeorm'));
  const other = await apply(page, { ...defaultConfig('sequelize'), name: 'Other projects' });
  const path = `/${saved.id}`;
  const edit = await request(page, 'PATCH', path + record('Workspace', 2), { name: 'Restored name' });
  expect(edit.status).toBe(200);
  const policy = rulesFor('can("manage", "all");');
  expect((await request(page, 'PUT', path + '/policy', { source: policy })).status).toBe(200);
  const bad = await request(page, 'PUT', path + '/policy', { source: rulesFor('can("read", "Missing");') });
  expect(bad.status).toBe(422);
  expect((await request<UseCase>(page, 'GET', path)).body.policy).toBe(policy);
  await page.reload();
  await expect(page.getByLabel('Saved use case').locator('option')).toHaveCount(4);
  expect((await request(page, 'GET', `/${other.id}${record('Workspace', 2)}`)).body).toMatchObject({ name: 'name 2' });
  const bytes = await page.evaluate(async path => {
    const response = await fetch(path, { headers: { 'x-playground-session': 'standalone' } });
    return [...new Uint8Array(await response.arrayBuffer())];
  }, base + path + '/database');

  const fresh = await browser.newPage();
  try {
    await start(fresh);
    const importFile = (name: string, buffer: Uint8Array) => fresh.locator('input[type=file]').setInputFiles({
      name, mimeType: 'application/vnd.sqlite3', buffer: Buffer.from(buffer),
    });
    await importFile('restored.sqlite', new Uint8Array(bytes));
    await expect(fresh.getByText('Use case imported.')).toBeVisible();
    const id = await fresh.getByLabel('Saved use case').inputValue();
    const restored = await request<UseCase>(fresh, 'GET', `/${id}`);
    expect(restored.body.config).toEqual(saved.config);
    expect(restored.body.policy).toBe(policy);
    expect((await request(fresh, 'GET', `/${id}${record('Workspace', 2)}`, undefined, 'maya')).status).toBe(403);
    expect((await request(fresh, 'DELETE', `/${id}/policy`)).status).toBe(200);
    expect((await request(fresh, 'GET', `/${id}${record('Workspace', 2)}`, undefined, 'maya')).body).toMatchObject({ name: 'Restored name' });

    await importFile('invalid.sqlite', new Uint8Array([0, 1, 2]));
    await expect(fresh.getByRole('alert').filter({ hasText: 'Invalid SQLite' })).toBeVisible();
    const sqlite = await initSqlJs();
    const bare = new sqlite.Database();
    bare.run('CREATE TABLE data (id integer)');
    await importFile('no-case.sqlite', bare.export());
    bare.close();
    await expect(fresh.getByRole('alert').filter({ hasText: 'no CASL Playground use case metadata' })).toBeVisible();
    const unsupported = new sqlite.Database(new Uint8Array(bytes));
    unsupported.run('UPDATE "__casl_playground_use_case" SET format = 999');
    await importFile('unsupported.sqlite', unsupported.export());
    unsupported.close();
    await expect(fresh.getByRole('alert').filter({ hasText: 'Unsupported use case snapshot format 999' })).toBeVisible();
    await expect(fresh.getByLabel('Saved use case')).toHaveValue(id);
  } finally {
    await fresh.close();
  }
});
