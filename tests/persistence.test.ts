import initSqlJs from 'sql.js';
import { expect, it } from 'vitest';
import { enableForeignKeys, initializeDatabase } from '../src/api/db/schema';
import { DatabaseSessions } from '../src/api/db/session-store';
import type { Snapshots } from '../src/api/db/snapshots';
import { findScenario } from '../src/scenarios';

const sqlite = await initSqlJs();
const scenario = findScenario('abac')!;

it('discards an in-memory commit when durable persistence fails, and keeps foreign keys enabled', async () => {
  const values = new Map<string, Uint8Array>();
  let failing = false;
  const snapshots: Snapshots = {
    read: async key => values.get(key),
    write: async (key, value) => {
      if (failing) throw new Error('Storage quota');
      values.set(key, value);
    },
    clear: async () => { values.clear(); },
  };
  const sessions = new DatabaseSessions(async () => sqlite, snapshots);
  const name = () => sessions.use('test', scenario, db => db.exec("SELECT name FROM projects WHERE id = 'atlas'")[0].values[0][0]);
  expect(await name()).toBe('Atlas API');
  failing = true;
  await expect(sessions.use('test', scenario, (db, commit) => {
    db.run("UPDATE projects SET name = 'Unsaved change' WHERE id = 'atlas'");
    commit();
  })).rejects.toThrow('Storage quota');
  expect(await name()).toBe('Atlas API');
  failing = false;
  await expect(sessions.use('test', scenario, db => db.run("DELETE FROM workspaces WHERE id = 'platform'")))
    .rejects.toThrow('FOREIGN KEY');
  await sessions.use('test', scenario, (db, commit) => {
    db.run("UPDATE projects SET name = 'Durable change' WHERE id = 'atlas'");
    commit();
  });
  const restarted = new DatabaseSessions(async () => sqlite, snapshots);
  expect(await restarted.use('test', scenario, db => db.exec("SELECT name FROM projects WHERE id = 'atlas'")[0].values[0][0])).toBe('Durable change');
});

it('serializes requests while a snapshot is being written', async () => {
  const values = new Map<string, Uint8Array>();
  const snapshots: Snapshots = {
    read: async key => values.get(key),
    write: async (key, value) => {
      await new Promise(resolve => setTimeout(resolve, 5));
      values.set(key, value);
    },
    clear: async () => { values.clear(); },
  };
  const sessions = new DatabaseSessions(async () => sqlite, snapshots);
  await Promise.all(['first', 'second'].map(id => sessions.use('test', scenario, (db, commit) => {
    db.run('INSERT INTO workspaces VALUES (?, ?, ?)', [id, id, 'tenant-1']);
    commit();
  })));
  const count = await sessions.use('test', scenario, db => db.exec('SELECT COUNT(*) FROM workspaces')[0].values[0][0]);
  expect(count).toBe(5);
});

it('opens an existing version-one snapshot and adds policy storage while keeping its records', async () => {
  const original = new sqlite.Database();
  enableForeignKeys(original);
  initializeDatabase(original, scenario.seed);
  original.run("UPDATE projects SET name = 'Existing workspace data' WHERE id = 'atlas'");
  let stored = original.export();
  original.close();
  const snapshots: Snapshots = {
    read: async () => stored,
    write: async (_key, value) => { stored = value; },
    clear: async () => {},
  };
  const sessions = new DatabaseSessions(async () => sqlite, snapshots);
  await sessions.use('existing', scenario, (db, commit) => {
    db.run("INSERT INTO playground_policy VALUES (1, 'draft')");
    commit();
  });
  const result = await sessions.use('existing', scenario, db => [
    db.exec("SELECT name FROM projects WHERE id = 'atlas'")[0].values[0][0],
    db.exec('SELECT source FROM playground_policy')[0].values[0][0],
  ]);
  expect(result).toEqual(['Existing workspace data', 'draft']);
});
