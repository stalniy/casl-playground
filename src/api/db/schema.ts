import type { Database } from "sql.js";
import type { Identity, ScenarioId, Seed } from "../../app/domain";
import { compileEditedAbility } from "../../auth/edited-ability";
import { defaultSql } from "./default-data"
import { userSql } from "./model";

export const schemaVersion = 3;

export function initializeDatabase(db: Database, seed: Seed) {
  db.exec(userSql + '\n' + defaultSql);
  for (const id of new Set(seed.identities.map(user => user.tenantId)))
    db.run("INSERT INTO tenants VALUES (?)", [id]);
  for (const role of new Set(seed.identities.map(user => user.role)))
    db.run("INSERT INTO roles VALUES (?)", [role]);
  for (const user of seed.identities)
    db.run("INSERT INTO users VALUES (?, ?, ?, ?)", [user.id, user.name, user.role, user.tenantId]);
  for (const workspace of seed.workspaces)
    db.run("INSERT INTO workspaces VALUES (?, ?, ?)", [
      workspace.id,
      workspace.name,
      workspace.tenantId,
    ]);
  for (const member of seed.workspaceMembers) {
    const workspace = seed.workspaces.find(row => row.id === member.workspaceId)!;
    db.run("INSERT INTO workspace_members VALUES (?, ?, ?)", [
      member.workspaceId,
      member.userId,
      workspace.tenantId,
    ]);
  }
  for (const project of seed.projects) {
    db.run("INSERT INTO projects VALUES (?, ?, ?, ?, ?)", [
      project.id,
      project.name,
      project.tenantId,
      project.workspaceId,
      project.status,
    ]);
    for (const member of project.memberships) {
      db.run("INSERT INTO project_memberships VALUES (?, ?, ?, ?)", [
        project.id,
        member.userId,
        project.tenantId,
        member.role,
      ]);
    }
  }
}

export function enableForeignKeys(db: Database) {
  db.run("PRAGMA foreign_keys = ON");
}

export function exportDatabase(db: Database) {
  const snapshot = db.export();
  enableForeignKeys(db);
  return snapshot;
}

export function ensureAbilitySchema(db: Database) {
  if (db.exec("PRAGMA user_version")[0].values[0][0] === 0) {
    db.exec(`
      CREATE TABLE playground_policy (id INTEGER PRIMARY KEY CHECK (id = 1), source TEXT NOT NULL);
      PRAGMA user_version = 1;
    `);
  }
}

export function migrateLegacyDatabase(db: Database, scenario: ScenarioId) {
  db.exec("BEGIN");
  try {
    db.exec(`
      DROP VIEW IF EXISTS project_admin_values;
      DROP VIEW IF EXISTS workspace_member_values;
      ALTER TABLE projects DROP COLUMN projectAdminIds;
      ALTER TABLE projects DROP COLUMN workspaceMemberIds;
    `);
    ensureAbilitySchema(db);
    const source = db.exec("SELECT source FROM playground_policy WHERE id = 1")[0]?.values[0][0];
    if (typeof source === "string") {
      try {
        const define = compileEditedAbility(source, scenario);
        const users = db.exec("SELECT id, name, role, tenantId FROM users")[0]?.values ?? [];
        for (const [id, name, role, tenantId] of users)
          define({ id, name, role, tenantId } as Identity);
      }
      catch {
        db.exec("DELETE FROM playground_policy WHERE id = 1");
      }
    }
    db.exec("COMMIT");
  }
  catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
