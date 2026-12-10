import type { Orm, UseCaseConfig } from './types';

const migration = `
CREATE TABLE workspaces (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'tenant-id'
);
CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'tenant-id',
  status TEXT NOT NULL DEFAULT FALSE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id)
);
CREATE TABLE project_memberships (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects (id),
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'tenant-id'
);
`.trim();

export const defaultSchemas: Record<Orm, string> = {
  drizzle: `
    export const Workspace = sqliteTable('workspaces', {
      id: integer().primaryKey(),
      name: text().notNull(),
      tenantId: text('tenant_id').notNull().default('tenant-1'),
    });

    export const Project = sqliteTable('projects', {
      id: integer().primaryKey(),
      name: text().notNull(),
      tenantId: text('tenant_id').notNull().default('tenant-1'),
      archived: integer({ mode: 'boolean' }).notNull().default(false),
      workspaceId: integer('workspace_id').notNull().references(() => Workspace.id),
    });

    export const ProjectMembership = sqliteTable('project_memberships', {
      id: integer().primaryKey(),
      projectId: integer('project_id').notNull().references(() => Project.id),
      userId: text('user_id').notNull(),
      role: text().notNull(),
      tenantId: text('tenant_id').notNull().default('tenant-1'),
    });
  `.trim().replace(/ {4}/g, ''),
  typeorm: `
    export const Workspace = new EntitySchema({
      name: 'Workspace',
      tableName: 'workspaces',
      columns: {
        id: { type: 'integer', primary: true, generated: 'increment' },
        name: { type: 'text' },
        tenantId: { type: 'text', name: 'tenant_id', default: 'tenant-1' },
      },
    });

    export const Project = new EntitySchema({
      name: 'Project',
      tableName: 'projects',
      columns: {
        id: { type: 'integer', primary: true, generated: 'increment' },
        name: { type: 'text' },
        tenantId: { type: 'text', name: 'tenant_id', default: 'tenant-1' },
        archived: { type: 'boolean', default: false },
        workspaceId: { type: 'integer', name: 'workspace_id' },
      },
      relations: {
        workspace: { type: 'many-to-one', target: 'Workspace', nullable: false, joinColumn: { name: 'workspace_id' } },
      },
    });

    export const ProjectMembership = new EntitySchema({
      name: 'ProjectMembership',
      tableName: 'project_memberships',
      columns: {
        id: { type: 'integer', primary: true, generated: 'increment' },
        projectId: { type: 'integer', name: 'project_id' },
        userId: { type: 'text', name: 'user_id' },
        role: { type: 'text' },
        tenantId: { type: 'text', name: 'tenant_id', default: 'tenant-1' },
      },
      relations: {
        project: { type: 'many-to-one', target: 'Project', nullable: false, joinColumn: { name: 'project_id' } },
      },
    });
  `.trim().replace(/ {4}/g, ''),
  mikro: `
    export const Workspace = new EntitySchema({
      name: 'Workspace',
      tableName: 'workspaces',
      properties: {
        id: { type: 'integer', primary: true },
        name: { type: 'text' },
        tenantId: { type: 'text', fieldName: 'tenant_id', default: 'tenant-1' },
      },
    });

    export const Project = new EntitySchema({
      name: 'Project',
      tableName: 'projects',
      properties: {
        id: { type: 'integer', primary: true },
        name: { type: 'text' },
        tenantId: { type: 'text', fieldName: 'tenant_id', default: 'tenant-1' },
        archived: { type: 'boolean', default: false },
        workspace: { kind: 'm:1', entity: () => 'Workspace', fieldName: 'workspace_id' },
      },
    });

    export const ProjectMembership = new EntitySchema({
      name: 'ProjectMembership',
      tableName: 'project_memberships',
      properties: {
        id: { type: 'integer', primary: true },
        project: { kind: 'm:1', entity: () => 'Project', fieldName: 'project_id' },
        userId: { type: 'text', fieldName: 'user_id' },
        role: { type: 'text' },
        tenantId: { type: 'text', fieldName: 'tenant_id', default: 'tenant-1' },
      },
    });
  `.trim().replace(/ {4}/g, ''),
  sequelize: `
    export const Workspace = sequelize.define('Workspace', {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.TEXT, allowNull: false },
      tenantId: { type: DataTypes.TEXT, field: 'tenant_id', allowNull: false, defaultValue: 'tenant-1' },
    }, { tableName: 'workspaces', timestamps: false });

    export const Project = sequelize.define('Project', {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.TEXT, allowNull: false },
      tenantId: { type: DataTypes.TEXT, field: 'tenant_id', allowNull: false, defaultValue: 'tenant-1' },
      archived: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    }, { tableName: 'projects', timestamps: false });

    Project.belongsTo(Workspace, { as: 'workspace', foreignKey: { name: 'workspaceId', field: 'workspace_id', allowNull: false } });

    export const ProjectMembership = sequelize.define('ProjectMembership', {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      userId: { type: DataTypes.TEXT, field: 'user_id', allowNull: false },
      role: { type: DataTypes.TEXT, allowNull: false },
      tenantId: { type: DataTypes.TEXT, field: 'tenant_id', allowNull: false, defaultValue: 'tenant-1' },
    }, { tableName: 'project_memberships', timestamps: false });

    ProjectMembership.belongsTo(Project, { as: 'project', foreignKey: { name: 'projectId', field: 'project_id', allowNull: false } });
  `.trim().replace(/ {4}/g, ''),
  objection: `
    export class Workspace extends Model {
      static tableName = 'workspaces';
      static idColumn = 'id';
    }

    export class Project extends Model {
      static tableName = 'projects';
      static idColumn = 'id';
      static relationMappings = {
        workspace: {
          relation: Model.BelongsToOneRelation,
          modelClass: Workspace,
          join: { from: 'projects.workspace_id', to: 'workspaces.id' },
        },
      };
    }

    export class ProjectMembership extends Model {
      static tableName = 'project_memberships';
      static idColumn = 'id';
      static relationMappings = {
        project: {
          relation: Model.BelongsToOneRelation,
          modelClass: Project,
          join: { from: 'project_memberships.project_id', to: 'projects.id' },
        },
      };
    }

    export const migration = \`
    ${migration}
    \`;
  `.trim().replace(/ {4}/g, ''),
};

export const schemaBindings: Record<Orm, string> = {
  drizzle: 'Drizzle SQLite builders and sql',
  typeorm: 'EntitySchema and TypeORM decorators',
  mikro: 'MikroORM EntitySchema and defineEntity',
  sequelize: 'sequelize, DataTypes, and Model',
  objection: 'Objection Model and knex',
};

export const userReferenceHelp: Record<Orm, string> = {
  drizzle: `// In an exported table: ownerId: text('owner_id').references(() => User.id)`,
  typeorm: `// In an exported EntitySchema's relations:
user: { type: 'many-to-one', target: User, joinColumn: { name: 'user_id' } }`,
  mikro: `// In an exported EntitySchema's properties:
user: { kind: 'm:1', entity: () => User, fieldName: 'user_id' }`,
  sequelize: `// After defining an exported model:
Ticket.belongsTo(User, { as: 'user', foreignKey: { name: 'userId', field: 'user_id' } });`,
  objection: `// In an exported model's relationMappings:
user: { relation: Model.BelongsToOneRelation, modelClass: User,
  join: { from: 'tickets.user_id', to: 'users.id' } }`,
};

export function defaultSeedSource(orm: Orm) {
  const workspaceKey = orm === 'mikro' || orm === 'objection' ? 'workspace_id' : 'workspaceId';
  const projectKey = orm === 'mikro' || orm === 'objection' ? 'project_id' : 'projectId';
  const userKey = orm === 'objection' ? 'user_id' : 'userId';
  const tenantKey = orm === 'objection' ? 'tenant_id' : 'tenantId';

  const workspaces = [
    { id: 1, name: 'Platform', tenantId: 'tenant-1' },
    { id: 2, name: 'Design', tenantId: 'tenant-1' },
    { id: 3, name: 'Orbit', tenantId: 'tenant-2' },
  ];

  return JSON.stringify({
    Workspace: workspaces,
    Project: [
      {
        id: 1,
        name: 'Atlas API',
        status: 'active',
        [workspaceKey]: workspaces[0].id,
        [tenantKey]: workspaces[0].tenantId,
      },
      {
        id: 2,
        name: 'Design System',
        status: 'planning',
        [workspaceKey]: workspaces[1].id,
        [tenantKey]: workspaces[1].tenantId,
      },
      {
        id: 3,
        name: 'Beacon Dashboard',
        status: 'active',
        [workspaceKey]: workspaces[0].id,
        [tenantKey]: workspaces[0].tenantId,
      },
      {
        id: 4,
        name: 'Orbit Launch',
        status: 'active',
        [workspaceKey]: workspaces[2].id,
        [tenantKey]: workspaces[2].tenantId,
      },
    ],
    ProjectMembership: [
      {
        id: 1,
        [projectKey]: 1,
        [userKey]: 'alice',
        role: 'manager'
      },
      {
        id: 2,
        [projectKey]: 2,
        [userKey]: 'maya',
        role: 'manager'
      },
      {
        id: 3,
        [projectKey]: 2,
        [userKey]: 'noah',
        role: 'manager'
      }
    ],
  }, null, 2);
}

export function defaultConfig(orm: Orm = 'drizzle'): UseCaseConfig {
  return {
    name: 'Projects',
    orm,
    source: defaultSchemas[orm],
    seed: { mode: 'generated', source: defaultSeedSource(orm) }
  };
}
