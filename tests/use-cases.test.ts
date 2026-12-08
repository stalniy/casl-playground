import initSqlJs from 'sql.js';
import { expect, test } from 'vitest';
import type { SnapshotCatalog } from '../src/api/db/snapshots';
import type { ExecutionTrace } from '../src/api/trace';
import { defaultConfig } from '../src/app/use-case/defaults';
import { UseCases } from '../src/api/use-cases/store';

const trace = (): ExecutionTrace => ({ authorization: [], steps: [], sql: [] });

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
