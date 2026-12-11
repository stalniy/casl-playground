import type { Database } from "sql.js";
import { seed } from "../../scenarios/seed";
import { userSql } from "./model";

export const defaultSql = `
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  tenantId TEXT NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  tenantId TEXT NOT NULL,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id),
  status TEXT NOT NULL CHECK (status IN ('active', 'planning', 'archived'))
);

CREATE TABLE project_memberships (
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL DEFAULT 'projectAdmin',
  PRIMARY KEY (projectId, userId)
);

CREATE TABLE workspace_memberships (
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (workspaceId, userId)
);
`;

export const defaultSeeds: Record<string, Record<string, unknown>[]> = {
  users: seed.identities.map(user => ({ ...user })),
  workspaces: seed.workspaces.map(workspace => ({ ...workspace })),
  projects: seed.projects.map(project => ({
    id: project.id,
    name: project.name,
    status: project.status,
    workspaceId: project.workspaceId,
    tenantId: project.tenantId,
  })),
  project_memberships: seed.projects.flatMap(project =>
    project.memberships.map(member => ({ projectId: project.id, ...member }))),
  workspace_memberships: seed.workspaceMembers,
};

export function createData(
  db: Database,
  sql: string,
  seeds: Record<string, Record<string, unknown>[]>,
) {
  db.run("PRAGMA foreign_keys = ON");
  db.run(userSql);
  db.exec(sql);
  db.run(
    "CREATE TABLE playground_model (id INTEGER PRIMARY KEY CHECK (id = 1), sql TEXT NOT NULL, seeds TEXT NOT NULL)",
  );
  db.run("INSERT INTO playground_model VALUES (1, ?, ?)", [sql, JSON.stringify(seeds)]);
  for (const [table, records] of Object.entries(seeds)) {
    for (const record of records) {
      const fields = Object.keys(record);
      const statement = `INSERT INTO "${table.replaceAll("\"", "\"\"")}" (${fields.map(field => `"${field.replaceAll("\"", "\"\"")}"`).join(", ")}) VALUES (${fields.map(() => "?").join(", ")})`;
      db.run(statement, Object.values(record) as (string | number | null)[]);
    }
  }
  const violations = db.exec("PRAGMA foreign_key_check")[0]?.values ?? [];
  if (violations.length) throw new Error(`Foreign key constraint failed in ${violations[0][0]}.`);
}
