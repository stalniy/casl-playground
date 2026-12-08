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
