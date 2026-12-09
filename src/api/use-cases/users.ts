import type { Database } from 'sql.js';
import type { Identity } from '../../app/domain';
import type { Mapping } from './orms';
import { quote, rows } from './sqlite';

export const userMapping: Mapping = {
  name: 'User', table: 'users', key: ['id'],
  fields: { id: 'id', name: 'name', role: 'role', tenantId: 'tenantId' },
};

export function provisionUsers(db: Database, mappings: Mapping[]) {
  if (mappings.some(mapping => mapping.name === 'User' || mapping.table === 'users')) {
    throw new Error('User and the users table are reserved. Reference users(id) from a custom model instead.');
  }
  const existing = rows<{ name: string; type: string }>(db,
    "SELECT name, type FROM sqlite_schema WHERE name = 'users'")[0];
  if (!existing) db.run('CREATE TABLE users (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, tenantId TEXT NOT NULL)');
  else {
    const columns = rows<{ name: string; type: string; notnull: number; pk: number }>(db, 'PRAGMA table_info(users)');
    const expected = ['id', 'name', 'role', 'tenantId'];
    if (existing.type !== 'table' || columns.length !== 4 ||
      columns.some((column, index) => column.name !== expected[index] || column.type.toUpperCase() !== 'TEXT' ||
        (index === 0 ? column.pk !== 1 : column.notnull !== 1))) {
      throw new Error('The reserved users table must have id TEXT PRIMARY KEY and name, role, tenantId TEXT NOT NULL.');
    }
  }
}

export function reconcileUsers(db: Database, users: readonly Identity[]) {
  const existing = rows<Identity>(db, 'SELECT id, name, role, tenantId FROM users');
  const byId = new Map(users.map(user => [user.id, user]));
  for (const row of existing) {
    const user = byId.get(row.id);
    if (user && (row.name !== user.name || row.role !== user.role || row.tenantId !== user.tenantId)) {
      throw new Error(`User ${row.id} conflicts with the session identity directory.`);
    }
  }
  for (const user of users) {
    if (!existing.some(row => row.id === user.id)) db.run(
      'INSERT INTO users (id, name, role, tenantId) VALUES (?, ?, ?, ?)',
      [user.id, user.name, user.role, user.tenantId]);
  }
  return existing.filter(row => !byId.has(row.id));
}

export function userReferences(db: Database) {
  const tables = rows<{ name: string }>(db,
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  for (const table of tables) {
    if (table.name === 'users') continue;
    const keys = rows<{ table: string; from: string }>(db, 'SELECT * FROM pragma_foreign_key_list(?)', [table.name]);
    if (!keys.some(key => key.table === 'users')) continue;
    const violations = rows<{ table: string; rowid: number | null; parent: string }>(db,
      `PRAGMA foreign_key_check(${quote(table.name)})`);
    const missing = violations.find(row => row.parent === 'users');
    if (missing) throw new Error(`${table.name} row ${missing.rowid ?? 'with a composite key'} references an unknown User ID. Add that User to seed.User or the session identity directory.`);
  }
}
