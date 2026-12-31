export const DEFAULT_READONLY_SCHEMA_SQL = `
-- built-in users table is read-only.
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  "tenantId" TEXT NOT NULL
);
-- end of readonly definition
`.trim();

export const DEFAULT_SCHEMA_SQL = `
CREATE TYPE role AS ENUM ('viewer', 'projectAdmin', 'workspaceAdmin');
CREATE TYPE tenant AS ENUM ('tenant-1', 'tenant-2');
CREATE TYPE project_status AS ENUM ('active', 'planning', 'archived');

ALTER TABLE users
  ALTER COLUMN role TYPE role USING role::role,
  ALTER COLUMN "tenantId" TYPE tenant USING "tenantId"::tenant;

-- @bind allows to bind user field to acting user field
COMMENT ON TABLE users IS '@bind("tenantId" = actor.tenantId)';

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  "tenantId" tenant NOT NULL
);
COMMENT ON TABLE workspaces IS '@bind("tenantId" = actor.tenantId)';

CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  "tenantId" tenant NOT NULL,
  "workspaceId" TEXT NOT NULL REFERENCES workspaces(id),
  status project_status NOT NULL,
  UNIQUE (id, "tenantId")
);
-- embedding allows to manage this entity through parent entity type
-- @embed(child_table via foreign_key_constraint as alias, ...) selects each enclosing link
COMMENT ON TABLE projects IS '@embed(project_memberships via "project_memberships_projectId_tenantId_fkey" as members) @bind("tenantId" = actor.tenantId)';

CREATE TABLE project_memberships (
  "tenantId" tenant NOT NULL,
  "projectId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES users(id),
  role role NOT NULL DEFAULT 'projectAdmin',
  PRIMARY KEY ("projectId", "userId"),
  FOREIGN KEY ("projectId", "tenantId") REFERENCES projects(id, "tenantId") ON DELETE CASCADE
);
COMMENT ON TABLE project_memberships IS '@bind("tenantId" = actor.tenantId)';
`;
