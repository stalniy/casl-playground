import type { Orm, UseCaseConfig } from './types';

const migration = `
CREATE TABLE workspaces (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id)
);
`.trim();

export const defaultSchemas: Record<Orm, string> = {
  drizzle: `export const Workspace = sqliteTable('workspaces', {
  id: integer().primaryKey(),
  name: text().notNull(),
});

export const Project = sqliteTable('projects', {
  id: integer().primaryKey(),
  name: text().notNull(),
  archived: integer({ mode: 'boolean' }).notNull().default(false),
  workspaceId: integer('workspace_id').notNull().references(() => Workspace.id),
});`,
  typeorm: `export const Workspace = new EntitySchema({
  name: 'Workspace',
  tableName: 'workspaces',
  columns: {
    id: { type: 'integer', primary: true, generated: 'increment' },
    name: { type: 'text' },
  },
});

export const Project = new EntitySchema({
  name: 'Project',
  tableName: 'projects',
  columns: {
    id: { type: 'integer', primary: true, generated: 'increment' },
    name: { type: 'text' },
    archived: { type: 'boolean', default: false },
    workspaceId: { type: 'integer', name: 'workspace_id' },
  },
  relations: {
    workspace: { type: 'many-to-one', target: 'Workspace', nullable: false, joinColumn: { name: 'workspace_id' } },
  },
});`,
  mikro: `export const Workspace = new EntitySchema({
  name: 'Workspace',
  tableName: 'workspaces',
  properties: {
    id: { type: 'integer', primary: true },
    name: { type: 'text' },
  },
});

export const Project = new EntitySchema({
  name: 'Project',
  tableName: 'projects',
  properties: {
    id: { type: 'integer', primary: true },
    name: { type: 'text' },
    archived: { type: 'boolean', default: false },
    workspace: { kind: 'm:1', entity: () => 'Workspace', fieldName: 'workspace_id' },
  },
});`,
  sequelize: `export const Workspace = sequelize.define('Workspace', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.TEXT, allowNull: false },
}, { tableName: 'workspaces', timestamps: false });

export const Project = sequelize.define('Project', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.TEXT, allowNull: false },
  archived: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, { tableName: 'projects', timestamps: false });

Project.belongsTo(Workspace, { as: 'workspace', foreignKey: { name: 'workspaceId', field: 'workspace_id', allowNull: false } });`,
  objection: `export class Workspace extends Model {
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

export const migration = \`
${migration}
\`;`,
};

export const schemaBindings: Record<Orm, string> = {
  drizzle: 'Drizzle SQLite builders and sql',
  typeorm: 'EntitySchema and TypeORM decorators',
  mikro: 'MikroORM EntitySchema and defineEntity',
  sequelize: 'sequelize, DataTypes, and Model',
  objection: 'Objection Model and knex',
};

export const userReferenceHelp: Record<Orm, string> = {
  drizzle: `const Users = sqliteTable('users', { id: text('id').primaryKey() });
// In an exported table: ownerId: text('owner_id').references(() => Users.id)`,
  typeorm: `// In an exported EntitySchema, declare ownerId as a text column.
// In an exported migration: FOREIGN KEY (owner_id) REFERENCES users(id)`,
  mikro: `// In an exported EntitySchema, declare ownerId as a text property with fieldName: 'owner_id'.
// In an exported migration: FOREIGN KEY (owner_id) REFERENCES users(id)`,
  sequelize: `// In an exported model's attributes:
ownerId: { type: DataTypes.TEXT, field: 'owner_id', references: { model: 'users', key: 'id' } }`,
  objection: `// In an exported migration: FOREIGN KEY (owner_id) REFERENCES users(id)
// Keep owner_id as a scalar column on the exported Objection model.`,
};

export function defaultSeedSource(orm: Orm) {
  const workspaceKey = orm === 'mikro' || orm === 'objection' ? 'workspace_id' : 'workspaceId';
  const ids = [1, 2, 3];
  return JSON.stringify({
    Workspace: ids.map(id => ({ id, name: `name ${id}` })),
    Project: ids.map(id => ({ id, name: `name ${id}`, archived: id % 2 === 0, [workspaceKey]: id })),
  }, null, 2);
}

export function defaultConfig(orm: Orm = 'drizzle'): UseCaseConfig {
  return { name: 'Projects', orm, source: defaultSchemas[orm], seed: { mode: 'generated', source: defaultSeedSource(orm) } };
}

export function rebacConfig(): UseCaseConfig {
  return {
    name: 'Projects · ReBAC', orm: 'drizzle',
    source: `export const Workspace = sqliteTable('workspaces', {
  id: text().primaryKey(), name: text().notNull(), tenantId: text('tenant_id').notNull(),
});
export const Project = sqliteTable('projects', {
  id: text().primaryKey(), name: text().notNull(), tenantId: text('tenant_id').notNull(),
  workspaceId: text('workspace_id').notNull().references(() => Workspace.id),
  projectAdminIds: text('project_admin_ids', { mode: 'json' }).notNull(),
});
export const ProjectMembership = sqliteTable('project_memberships', {
  projectId: text('project_id').notNull().references(() => Project.id),
  userId: text('user_id').notNull(), role: text().notNull(),
}, table => [primaryKey({ columns: [table.projectId, table.userId] })]);`,
    seed: { mode: 'manual', source: JSON.stringify({
      Workspace: [
        { id: 'platform', name: 'Platform', tenantId: 'tenant-1' },
        { id: 'design', name: 'Design', tenantId: 'tenant-1' },
        { id: 'orbit', name: 'Orbit', tenantId: 'tenant-2' },
      ],
      Project: [
        { id: 'atlas', name: 'Atlas API', tenantId: 'tenant-1', workspaceId: 'platform', projectAdminIds: ['alice'] },
        { id: 'studio', name: 'Design System', tenantId: 'tenant-1', workspaceId: 'design', projectAdminIds: ['alice'] },
        { id: 'beacon', name: 'Beacon Dashboard', tenantId: 'tenant-1', workspaceId: 'platform', projectAdminIds: ['maya'] },
        { id: 'orbit-launch', name: 'Orbit Launch', tenantId: 'tenant-2', workspaceId: 'orbit', projectAdminIds: ['noah'] },
      ],
      ProjectMembership: [
        { projectId: 'atlas', userId: 'alice', role: 'manager' },
        { projectId: 'studio', userId: 'alice', role: 'manager' },
        { projectId: 'beacon', userId: 'maya', role: 'manager' },
        { projectId: 'orbit-launch', userId: 'noah', role: 'manager' },
      ],
    }, null, 2) },
  };
}
