import type { Database } from 'sql.js';
import type { Seed } from '../../app/domain';

export const schemaVersion = 1;

export function initializeDatabase(db: Database, seed: Seed) {
  db.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE roles (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE users (
      id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL REFERENCES roles(id),
      tenantId TEXT NOT NULL REFERENCES tenants(id), UNIQUE (id, tenantId)
    );
    CREATE TABLE workspaces (
      id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, tenantId TEXT NOT NULL REFERENCES tenants(id),
      UNIQUE (id, tenantId)
    );
    CREATE TABLE projects (
      id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, tenantId TEXT NOT NULL REFERENCES tenants(id),
      workspaceId TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('active', 'planning', 'archived')),
      projectAdminIds TEXT NOT NULL CHECK (json_valid(projectAdminIds)),
      workspaceMemberIds TEXT NOT NULL CHECK (json_valid(workspaceMemberIds)),
      UNIQUE (id, tenantId), FOREIGN KEY (workspaceId, tenantId) REFERENCES workspaces(id, tenantId)
    );
    CREATE TABLE workspace_members (
      workspaceId TEXT NOT NULL, userId TEXT NOT NULL, tenantId TEXT NOT NULL,
      PRIMARY KEY (workspaceId, userId),
      FOREIGN KEY (workspaceId, tenantId) REFERENCES workspaces(id, tenantId) ON DELETE CASCADE,
      FOREIGN KEY (userId, tenantId) REFERENCES users(id, tenantId)
    );
    CREATE TABLE project_memberships (
      projectId TEXT NOT NULL, userId TEXT NOT NULL, tenantId TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role = 'projectAdmin') REFERENCES roles(id),
      PRIMARY KEY (projectId, userId),
      FOREIGN KEY (projectId, tenantId) REFERENCES projects(id, tenantId) ON DELETE CASCADE,
      FOREIGN KEY (userId, tenantId) REFERENCES users(id, tenantId)
    );
    CREATE INDEX projects_by_workspace ON projects(workspaceId);
    CREATE VIEW project_admin_values AS
      SELECT p.id AS projectId, member.value FROM projects p, json_each(p.projectAdminIds) member;
    CREATE VIEW workspace_member_values AS
      SELECT p.id AS projectId, member.value FROM projects p, json_each(p.workspaceMemberIds) member;
  `);
  for (const id of new Set(seed.identities.map(user => user.tenantId))) db.run('INSERT INTO tenants VALUES (?)', [id]);
  for (const role of new Set(seed.identities.map(user => user.role))) db.run('INSERT INTO roles VALUES (?)', [role]);
  for (const user of seed.identities) db.run('INSERT INTO users VALUES (?, ?, ?, ?)', [user.id, user.name, user.role, user.tenantId]);
  for (const workspace of seed.workspaces) db.run('INSERT INTO workspaces VALUES (?, ?, ?)', [workspace.id, workspace.name, workspace.tenantId]);
  for (const project of seed.projects) {
    db.run('INSERT INTO projects VALUES (?, ?, ?, ?, ?, ?, ?)', [
      project.id, project.name, project.tenantId, project.workspaceId, project.status,
      JSON.stringify(project.projectAdminIds), JSON.stringify(project.workspaceMemberIds),
    ]);
    for (const member of project.workspaceMemberIds) {
      db.run('INSERT OR IGNORE INTO workspace_members VALUES (?, ?, ?)', [project.workspaceId, member, project.tenantId]);
    }
    for (const member of project.memberships) {
      db.run('INSERT INTO project_memberships VALUES (?, ?, ?, ?)', [project.id, member.userId, project.tenantId, member.role]);
    }
  }
}

export function enableForeignKeys(db: Database) {
  db.run('PRAGMA foreign_keys = ON');
}

export function exportDatabase(db: Database) {
  const snapshot = db.export();
  enableForeignKeys(db);
  return snapshot;
}

export function ensureAbilitySchema(db: Database) {
  // Existing sessions have user_version 0 and keep all their seeded or edited records.
  if (db.exec('PRAGMA user_version')[0].values[0][0] === 0) {
    db.exec(`
      CREATE TABLE playground_policy (id INTEGER PRIMARY KEY CHECK (id = 1), source TEXT NOT NULL);
      PRAGMA user_version = 1;
    `);
  }
}
