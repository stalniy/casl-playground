import initSqlJs from 'sql.js';
import { expect, test } from 'vitest';
import type { SnapshotCatalog } from '../src/api/db/snapshots';
import type { ExecutionTrace } from '../src/api/trace';
import { defaultConfig } from '../src/app/use-case/defaults';
import { ormNames, type Orm } from '../src/app/use-case/types';
import { UseCases } from '../src/api/use-cases/store';
import { abilityFor } from '../src/app/use-case/policy';
import { executeRecord } from '../src/api/use-cases/records';
import { Hono } from 'hono';
import type { Environment } from '../src/api/context';
import { registerUseCases } from '../src/api/routes/routes';
import { createApi } from '../src/api/routes';

const trace = (): ExecutionTrace => ({ authorization: [], steps: [], sql: [] });

test('only the use-case API is registered', async () => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key), write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)), clear: async () => values.clear(),
  });
  const api = createApi('/api', cases);
  expect((await api.request('http://localhost/api/health')).status).toBe(200);
  for (const path of ['/projects', '/projects/atlas', '/workspaces', '/workspaces/platform', '/ability']) {
    expect((await api.request(`http://localhost/api${path}`)).status, path).toBe(404);
  }
});

test.each(Object.keys(ormNames) as Orm[])('%s default schema exposes seeded ProjectMembership records', async orm => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key), write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)), clear: async () => values.clear(),
  });
  const active = await cases.apply(orm, 'case', defaultConfig(orm), trace(), {});
  const membership = active.models.find(model => model.name === 'ProjectMembership');
  expect(membership?.relations.some(relation => relation.target === 'Project')).toBe(true);
  expect(membership?.fields.some(field => field.name === 'tenantId' || field.name === 'tenant_id')).toBe(true);
  const rows = await cases.use(orm, 'case', trace(), connection => connection.query('SELECT project_id, user_id, role FROM project_memberships'));
  expect(rows).toEqual([
    { project_id: 1, user_id: 'alice', role: 'manager' },
    { project_id: 2, user_id: 'noah', role: 'manager' },
    { project_id: 3, user_id: 'maya', role: 'manager' },
  ]);
});

test('User references survive export and import and reject conflicting identities', async () => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key),
    write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)),
    clear: async prefix => { for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key); },
  });
  const config = {
    name: 'User links', orm: 'drizzle' as const,
    source: `export const Ticket = sqliteTable('tickets', {
      id: integer().primaryKey(),
      ownerId: text('owner_id').notNull().references(() => User.id),
    });`,
    seed: { mode: 'manual' as const, source: JSON.stringify({
      User: [{ id: 'guest-1', name: 'Guest', role: 'viewer', tenantId: 'north' }],
      Ticket: [{ id: 1, ownerId: 'guest-1' }],
    }) },
  };
  const applied = await cases.apply('first', 'case', config, trace(), {});
  expect(applied.models.find(model => model.name === 'User')?.operations).toEqual(['read']);
  expect(applied.models.find(model => model.name === 'Ticket')?.relations[0].target).toBe('User');
  expect(applied.models.find(model => model.name === 'User')?.relations[0].cardinality).toBe('many');
  expect((await cases.listUsers('first')).users.some(user => user.id === 'guest-1')).toBe(true);
  const imported = await cases.import('second', await cases.export('first', 'case'));
  expect(imported.models.find(model => model.name === 'User')?.operations).toEqual(['read']);
  expect((await cases.listUsers('second')).users.some(user => user.id === 'guest-1')).toBe(true);
  const generated = await cases.apply('first', 'generated', { ...config, seed: { mode: 'generated', source: '{}' } }, trace(), {});
  expect(generated.warnings).toEqual([]);
  expect(await cases.use('first', 'generated', trace(), connection => connection.query('SELECT owner_id FROM tickets')))
    .toHaveLength(3);
  const before = values.get('use-cases/first/case');
  await expect(cases.apply('first', 'case', { ...config, seed: { ...config.seed, source: JSON.stringify({
    User: [{ id: 'guest-1', name: 'Different', role: 'viewer', tenantId: 'north' }],
    Ticket: [{ id: 1, ownerId: 'guest-1' }],
  }) } }, trace(), { revision: applied.revision, confirmed: true })).rejects.toThrow('conflicts');
  expect(values.get('use-cases/first/case')).toEqual(before);
  const corrupted = new sqlite.Database(await cases.export('first', 'case'));
  corrupted.run('PRAGMA foreign_keys = OFF');
  corrupted.run('DELETE FROM users WHERE id = ?', ['guest-1']);
  const missingUser = corrupted.export();
  corrupted.close();
  const thirdDirectory = values.get('use-case-identities/third/directory');
  await expect(cases.import('third', missingUser)).rejects.toThrow('unknown User ID');
  expect(values.get('use-case-identities/third/directory')).toEqual(thirdDirectory);
  const conflicting = new sqlite.Database(await cases.export('first', 'case'));
  conflicting.run('UPDATE users SET name = ? WHERE id = ?', ['Impostor', 'guest-1']);
  const conflictBytes = conflicting.export();
  conflicting.close();
  const firstDirectory = values.get('use-case-identities/first/directory');
  await expect(cases.import('first', conflictBytes)).rejects.toThrow('conflicts');
  expect(values.get('use-case-identities/first/directory')).toEqual(firstDirectory);
});

const userReferenceSchemas: Record<Orm, string> = {
  drizzle: `export const Ticket = sqliteTable('tickets', {
    id: integer().primaryKey(), userId: text('user_id').references(() => User.id),
  });`,
  typeorm: `export const Ticket = new EntitySchema({
    name: 'Ticket', tableName: 'tickets',
    columns: { id: { type: 'integer', primary: true }, userId: { type: 'text', name: 'user_id' } },
    relations: { user: { type: 'many-to-one', target: User, joinColumn: { name: 'user_id' } } },
  });`,
  mikro: `export const Ticket = new EntitySchema({
    name: 'Ticket', tableName: 'tickets',
    properties: { id: { type: 'integer', primary: true }, user: { kind: 'm:1', entity: () => User, fieldName: 'user_id' } },
  });`,
  sequelize: `export const Ticket = sequelize.define('Ticket', {
    id: { type: DataTypes.INTEGER, primaryKey: true },
  }, { tableName: 'tickets', timestamps: false });
  Ticket.belongsTo(User, { as: 'user', foreignKey: { name: 'userId', field: 'user_id' } });`,
  objection: `export class Ticket extends Model {
    static tableName = 'tickets';
    static idColumn = 'id';
    static relationMappings = {
      user: { relation: Model.BelongsToOneRelation, modelClass: User,
        join: { from: 'tickets.user_id', to: 'users.id' } },
    };
  }
  export const migration = 'CREATE TABLE tickets (id INTEGER PRIMARY KEY, user_id TEXT REFERENCES users(id))';`,
};

test.each(Object.keys(ormNames) as Orm[])('%s schema can reference the built-in User', async orm => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key), write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)), clear: async () => values.clear(),
  });
  const active = await cases.apply(orm, 'user-reference', {
    name: 'User reference', orm, source: userReferenceSchemas[orm],
    seed: { mode: 'manual', source: '{}' },
  }, trace(), {});
  expect(active.models.find(model => model.name === 'Ticket')?.relations.some(relation => relation.target === 'User')).toBe(true);
  expect(active.models.find(model => model.name === 'User')?.operations).toEqual(['read']);
});

test('a failed IndexedDB write leaves the prior policy, schema, and edited records available', async () => {
  const values = new Map<string, Uint8Array>();
  let writeFails = false;
  const snapshots: SnapshotCatalog = {
    read: async key => values.get(key),
    write: async (key, value) => {
      if (writeFails) throw new Error('test quota exhausted');
      values.set(key, value);
    },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)),
    clear: async () => values.clear(),
  };
  const sqlite = await initSqlJs();
  const cases = new UseCases(async () => sqlite, snapshots);
  const first = await cases.apply('session', 'case', defaultConfig(), trace(), {});
  const legacyPolicy = JSON.stringify({
    editor: [{ action: 'manage', subject: 'all', reason: 'Edit this use case' }],
    reader: [{ action: 'read', subject: 'Workspace', conditions: { id: { $gte: 2 } } }],
  });
  const edited = await cases.policy('session', 'case', trace(), legacyPolicy);
  expect(edited.policy).toContain('export function rulesFor(user: User)');
  expect(edited.policy).toContain('user.id === "alice"');
  expect(edited.policy).toContain('user.id === "maya"');
  expect(edited.policy).toContain('.because("Edit this use case")');
  await cases.use('session', 'case', trace(), async (connection, _case, save) => {
    await connection.query('UPDATE workspaces SET name = ? WHERE id = ?', ['kept', 1]);
    save();
  });
  const oldSnapshot = new sqlite.Database(await cases.export('session', 'case'));
  const table = '"__casl_playground_use_case"';
  const metadata = JSON.parse(String(oldSnapshot.exec(`SELECT metadata FROM ${table}`)[0].values[0][0]));
  oldSnapshot.run(`UPDATE ${table} SET metadata = ?`, [JSON.stringify({ ...metadata, policy: legacyPolicy })]);
  values.set('use-cases/session/case', oldSnapshot.export());
  oldSnapshot.close();
  const before = await cases.export('session', 'case');

  writeFails = true;
  await expect(cases.apply('session', 'case', { ...defaultConfig(), name: 'replaced' }, trace(), {
    revision: edited.revision, confirmed: true, defaultPolicy: true,
  })).rejects.toThrow('IndexedDB could not save');
  await expect(cases.policy('session', 'case', trace())).rejects.toThrow('IndexedDB could not save');

  expect(await cases.export('session', 'case')).toEqual(before);
  const current = await cases.get('session', 'case');
  expect(current.config).toEqual(first.config);
  expect(current.policy).toBe(edited.policy);
  expect(await cases.use('session', 'case', trace(), connection =>
    connection.query('SELECT name FROM workspaces WHERE id = ?', [1]))).toEqual([{ name: 'kept' }]);
  expect(await cases.list('another-session')).toEqual([]);
});

test('generated seeds repeat for the same configuration', async () => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key),
    write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)),
    clear: async () => values.clear(),
  });
  await cases.apply('session', 'first', defaultConfig(), trace(), {});
  await cases.apply('session', 'second', defaultConfig(), trace(), {});
  const projects = (id: string) => cases.use('session', id, trace(), connection =>
    connection.query('SELECT * FROM projects ORDER BY id'));
  expect(await projects('first')).toHaveLength(3);
  expect(await projects('first')).toEqual(await projects('second'));

  const legacy = defaultConfig();
  legacy.source = legacy.source.replaceAll('export const ', 'const ') + '\nreturn { models: { Workspace, Project } };';
  await cases.apply('session', 'legacy', legacy, trace(), {});
  expect(await projects('legacy')).toEqual(await projects('first'));
});

test('ABAC starter scopes records to the acting tenant', async () => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key), write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)), clear: async () => values.clear(),
  });
  const active = await cases.starter('abac', trace(), 'abac');
  const project = active.models.find(model => model.name === 'Project')!;
  const list = (identity: string) => cases.use('abac', 'starter', trace(), (connection, current) => executeRecord({
    connection, models: current.models, ability: abilityFor(current.policy, identity), trace: trace(),
  }, project, 'read', undefined)) as Promise<{ id: number }[]>;
  expect((await list('alice')).map(row => row.id)).toEqual([1, 3]);
  expect((await list('noah')).map(row => row.id)).toEqual([2]);
});

test('generic ReBAC preset combines tenant and workspace filters in SQL', async () => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key), write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)), clear: async () => values.clear(),
  });
  const active = await cases.apply('generic-rebac', 'case', defaultConfig(), trace(), { preset: 'rebac' });
  expect(active.relationshipApproach).toBeUndefined();
  const project = active.models.find(model => model.name === 'Project')!;
  const rows = await cases.use('generic-rebac', 'case', trace(), (connection, current) => executeRecord({
    connection, models: current.models, ability: abilityFor(current.policy, 'alice'), trace: trace(),
  }, project, 'read', undefined)) as { id: number }[];
  expect(rows.map(row => row.id)).toEqual([1]);
  const membership = active.models.find(model => model.name === 'ProjectMembership')!;
  const memberships = await cases.use('generic-rebac', 'case', trace(), (connection, current) => executeRecord({
    connection, models: current.models, ability: abilityFor(current.policy, 'alice'), trace: trace(),
  }, membership, 'read', undefined)) as { id: number }[];
  expect(memberships.map(row => row.id)).toEqual([1, 3]);
});

test('ReBAC starter switches policy predicates over the same membership data', async () => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  let writeFails = false;
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key), write: async (key, value) => {
      if (writeFails) throw new Error('test save failure');
      values.set(key, value);
    },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)), clear: async () => values.clear(),
  });
  const useCase = await cases.starter('rebac', trace(), 'rebac');
  expect(useCase.relationshipApproach).toBe('denormalized');
  const project = useCase.models.find(model => model.name === 'Project')!;
  const list = (mode: 'denormalized' | 'sql') => cases.use('rebac', 'starter', trace(), (connection, active) =>
    executeRecord({ connection, models: active.models, ability: abilityFor(active.policy, 'maya', undefined, mode), trace: trace() },
      project, 'update', 'beacon', {}));
  expect((await list('denormalized') as Record<string, unknown>).id).toBe('beacon');
  expect((await list('sql') as Record<string, unknown>).id).toBe('beacon');
  const predicateFor = async (mode: 'denormalized' | 'sql') => {
    const execution = trace();
    await cases.use('rebac', 'starter', execution, (connection, active) => executeRecord({
      connection, models: active.models, ability: abilityFor(active.policy, 'maya', undefined, mode), trace: execution,
    }, project, 'update', 'beacon', {}));
    return execution.authorization.find(entry => entry.stage === 'sql-filter')!;
  };
  const denormalized = await predicateFor('denormalized');
  const normalized = await predicateFor('sql');
  expect(denormalized.predicate).toContain('json_each');
  expect(normalized.predicate).toContain('project_memberships');
  expect(denormalized.params).toContain('maya');
  expect(normalized.params).toContain('maya');
  const updateAs = (identity: string, mode: 'denormalized' | 'sql', id: string) =>
    cases.use('rebac', 'starter', trace(), (connection, active) => executeRecord({
      connection, models: active.models, ability: abilityFor(active.policy, identity, undefined, mode), trace: trace(),
    }, project, 'update', id, {}));
  for (const mode of ['denormalized', 'sql'] as const) {
    await expect(updateAs('maya', mode, 'atlas')).rejects.toThrow();
    expect((await updateAs('eli', mode, 'atlas') as Record<string, unknown>).id).toBe('atlas');
    await expect(updateAs('eli', mode, 'orbit-launch')).rejects.toThrow();
  }
  const membershipModel = useCase.models.find(model => model.name === 'ProjectMembership')!;
  const visibleMemberships = await cases.use('rebac', 'starter', trace(), (connection, active) =>
    executeRecord({ connection, models: active.models, ability: abilityFor(active.policy, 'maya'), trace: trace() },
      membershipModel, 'read', undefined));
  expect(visibleMemberships).toHaveLength(3);
  const switched = await cases.approach('rebac', 'starter', trace(), 'sql');
  expect(switched.relationshipApproach).toBe('sql');
  const projectRows = await cases.use('rebac', 'starter', trace(), (connection, active) => executeRecord({
    connection, models: active.models, ability: abilityFor(active.policy, 'eli', undefined, 'sql'), trace: trace(),
  }, active.models.find(model => model.name === 'Project')!, 'read', undefined)) as Record<string, unknown>[];
  expect(projectRows.find(row => row.id === 'atlas')?.memberships).toEqual(expect.arrayContaining([
    expect.objectContaining({ userId: 'alice' }),
  ]));
  expect((await cases.get('rebac', 'starter')).relationshipApproach).toBe('sql');
  const imported = await cases.import('rebac', await cases.export('rebac', 'starter'));
  expect(imported.relationshipApproach).toBe('sql');
  await expect(cases.policy('rebac', 'starter', trace(), `export function rulesFor(user: User, mode: RelationshipMode) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    if (mode === "sql") can("read", "Project", { unsupported: user.id });
    return build();
  }`)).rejects.toThrow('Unknown policy field');
  expect((await cases.get('rebac', 'starter')).relationshipApproach).toBe('sql');

  const app = new Hono<Environment>();
  registerUseCases(app, cases);
  const edit = (identity: string, userId: string, member: boolean) => app.request(
    '/use-cases/starter/projects/atlas/memberships', {
      method: 'PATCH', headers: { 'x-playground-session': 'rebac', 'x-playground-identity': identity,
        'content-type': 'application/json' }, body: JSON.stringify({ userId, member }),
    }, { trace: trace() },
  );
  expect((await edit('alice', 'maya', true)).status).toBe(403);
  expect((await edit('eli', 'noah', true)).status).toBe(403);
  expect((await edit('eli', 'maya', true)).status).toBe(200);
  for (const mode of ['denormalized', 'sql'] as const) {
    expect((await updateAs('maya', mode, 'atlas') as Record<string, unknown>).id).toBe('atlas');
  }
  expect((await edit('eli', 'maya', true)).status).toBe(200);
  const members = () => cases.use('rebac', 'starter', trace(), connection => connection.query(
    'SELECT user_id FROM project_memberships WHERE project_id = ? ORDER BY user_id', ['atlas']));
  expect((await members()).map(row => row.user_id)).toEqual(['alice', 'maya']);
  expect((await cases.use('rebac', 'starter', trace(), connection => connection.query(
    'SELECT project_admin_ids FROM projects WHERE id = ?', ['atlas'])))[0].project_admin_ids).toBe('["alice","maya"]');
  expect((await edit('eli', 'maya', false)).status).toBe(200);
  expect((await members()).map(row => row.user_id)).toEqual(['alice']);
  writeFails = true;
  expect((await edit('eli', 'maya', true)).status).toBe(500);
  expect((await members()).map(row => row.user_id)).toEqual(['alice']);
  writeFails = false;
  for (const mode of ['denormalized', 'sql'] as const) {
    await expect(updateAs('maya', mode, 'atlas')).rejects.toThrow();
  }
});

test.each(Object.keys(ormNames) as Orm[])('%s uses related parent state for SQL and object checks', async orm => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key), write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)), clear: async () => values.clear(),
  });
  const policy = `export function rulesFor(user: User) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can("read", "Project", { workspace: { name: "name 1" } });
    return build();
  }`;
  const active = await cases.apply('relations', orm, defaultConfig(orm), trace(), { policy });
  const model = active.models.find(item => item.name === 'Project')!;
  const execution = trace();
  const visible = await cases.use('relations', orm, execution, (connection, useCase) =>
    executeRecord({ connection, models: useCase.models, ability: abilityFor(useCase.policy, 'maya'), trace: execution },
      model, 'read', undefined));
  expect(visible).toHaveLength(1);
  expect((visible as Record<string, unknown>[])[0].workspace).toBeNull();
  expect(execution.authorization.some(entry => entry.stage === 'sql-filter' && entry.predicate.includes('EXISTS'))).toBe(true);
});

test('a to-many relation requires one row to satisfy the whole condition', async () => {
  const sqlite = await initSqlJs();
  const values = new Map<string, Uint8Array>();
  const cases = new UseCases(async () => sqlite, {
    read: async key => values.get(key), write: async (key, value) => { values.set(key, value); },
    keys: async prefix => [...values.keys()].filter(key => key.startsWith(prefix)), clear: async () => values.clear(),
  });
  const config = {
    ...defaultConfig(),
    source: `export const Workspace = sqliteTable('workspaces', {
      id: integer().primaryKey(), state: text().notNull(),
    });
    export const Project = sqliteTable('projects', {
      id: integer().primaryKey(), workspaceId: integer('workspace_id').references(() => Workspace.id),
    });
    export const Grant = sqliteTable('grants', {
      id: integer().primaryKey(), projectId: integer('project_id').notNull().references(() => Project.id),
      userId: text('user_id').notNull(), role: text().notNull(),
    });`,
    seed: { mode: 'manual' as const, source: JSON.stringify({
      Workspace: [{ id: 1, state: 'open' }],
      Project: [{ id: 1, workspaceId: 1 }, { id: 2, workspaceId: null }],
      Grant: [
        { id: 1, projectId: 1, userId: 'maya', role: 'viewer' },
        { id: 2, projectId: 1, userId: 'alice', role: 'manager' },
      ],
    }) },
  };
  const policy = `export function rulesFor(user: User) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can("read", "Project", { workspace: { state: "open" } });
    can("update", "Project", { grants: { $elemMatch: { userId: user.id, role: "manager" } } });
    return build();
  }`;
  const active = await cases.apply('relations', 'many', config, trace(), { policy });
  const project = active.models.find(item => item.name === 'Project')!;
  const run = (action: 'read' | 'update', id?: string) => cases.use('relations', 'many', trace(),
    (connection, useCase) => executeRecord({ connection, models: useCase.models,
      ability: abilityFor(useCase.policy, 'maya'), trace: trace() }, project, action, id, action === 'update' ? {} : undefined));
  expect((await run('read') as Record<string, unknown>[]).map(row => row.id)).toEqual([1]);
  await expect(run('read', '2')).rejects.toThrow();
  await expect(run('update', '1')).rejects.toThrow();
  await cases.use('relations', 'many', trace(), async (connection, _case, save) => {
    await connection.query('INSERT INTO grants (id, project_id, user_id, role) VALUES (?, ?, ?, ?)', [3, 1, 'maya', 'manager']);
    save();
  });
  expect((await run('update', '1') as Record<string, unknown>).id).toBe(1);
});
