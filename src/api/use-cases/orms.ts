import * as drizzleSchema from 'drizzle-orm/sqlite-core';
import { parse, type Pattern } from 'acorn';
import { getTableColumns, getTableName, is, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/sql-js';
import { createDrizzleSchema } from './drizzle-schema';
import * as typeorm from 'typeorm';
import { EntitySchema, defineEntity, MikroORM } from '@mikro-orm/sql-js';
import { CompiledQuery } from 'kysely';
import { Sequelize, DataTypes, Model as SequelizeModel, QueryTypes, type ModelStatic } from 'sequelize';
import knexFactory, { type Knex } from 'knex';
import { Model as ObjectionModel } from 'objection';
import type { Database, SqlJsStatic, SqlValue } from 'sql.js';
import type { ExecutionTrace } from '../trace';
import { observeSqlite, rows } from './sqlite';
import { selectFields } from './models';
import type { Field, Model, Orm, RecordData } from '../../app/use-case/types';

export interface Mapping {
  name: string;
  table: string;
  fields?: Record<string, string>;
  types?: Record<string, Field['type']>;
  key?: string[];
  relationNames?: Record<string, string>;
}

export type Filter = { sql: string; params: SqlValue[] };
export type ColumnValues = readonly (readonly [string, SqlValue])[];

export interface RecordQueries {
  list(model: Model, filter: Filter, single: boolean): Promise<RecordData[]>;
  insert(model: Model, values: ColumnValues): Promise<RecordData[]>;
  update(model: Model, values: ColumnValues, filter: Filter): Promise<RecordData[]>;
  delete(model: Model, filter: Filter): Promise<number>;
}

export interface OrmConnection {
  db: Database;
  query: (sql: string, params?: SqlValue[]) => Promise<RecordData[]>;
  close: () => Promise<void>;
  records?: RecordQueries;
}

interface Schema {
  models: Record<string, unknown>;
  migration?: string;
}

function bindingNames(pattern: Pattern): string[] {
  switch (pattern.type) {
    case 'Identifier': return [pattern.name];
    case 'AssignmentPattern': return bindingNames(pattern.left);
    case 'RestElement': return bindingNames(pattern.argument);
    case 'ArrayPattern': return pattern.elements.flatMap(element => element ? bindingNames(element) : []);
    case 'ObjectPattern': return pattern.properties.flatMap(property =>
      bindingNames(property.type === 'Property' ? property.value : property));
    default: throw new Error('Export a named schema binding.');
  }
}

function compileSchema(source: string, bindings: string[]) {
  const module = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: false });

  const exports = new Map<string, string>();
  const statements: string[] = [];
  let offset = 0;
  for (const statement of module.body) {
    switch (statement.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
        throw new Error('Use the available ORM bindings and export local models.');
      case 'ExportDefaultDeclaration':
        throw new Error('Use named exports for your models.');
      case 'ExportNamedDeclaration': {
        if (statement.source) throw new Error('Use the available ORM bindings and export local models.');
        const { declaration, specifiers } = statement;
        statements.push(source.slice(offset, statement.start));
        if (declaration) {
          const names = declaration.type === 'VariableDeclaration'
            ? declaration.declarations.flatMap(variable => bindingNames(variable.id))
            : [declaration.id.name];
          for (const name of names) exports.set(name, name);
          offset = declaration.start;
        } else {
          for (const { local, exported } of specifiers) {
            const name = exported.type === 'Identifier' ? exported.name : String(exported.value);
            if (name === 'default') throw new Error('Use named exports for your models.');
            exports.set(name, local.type === 'Identifier' ? local.name : String(local.value));
          }
          statements.push(';');
          offset = statement.end;
        }
      }
    }
  }
  statements.push(source.slice(offset));
  const migration = exports.get('migration') ?? 'void 0';
  exports.delete('migration');
  if (!exports.size) throw new Error('Export at least one model by its CASL subject name.');
  const models = Array.from(exports, ([name, binding]) => `[${JSON.stringify(name)}]: ${binding}`);
  return new Function(...bindings, `"use strict";
    return (() => {
      ${statements.join('')}
      return { models: { ${models.join(', ')} }, migration: ${migration} };
    })();`);
}

function readSchema(source: string, bindings: Record<string, unknown>): Schema {
  const available = Object.entries(bindings).filter(([name]) => /^[A-Za-z_$][\w$]*$/.test(name) &&
    !['default', 'export', 'import', 'class', 'function', 'return', 'new', 'const', 'let', 'var'].includes(name));
  const schema = compileSchema(source, available.map(([name]) => name))(...available.map(([, value]) => value));
  if (!schema || !schema.models || typeof schema.models !== 'object' || Array.isArray(schema.models)) {
    throw new Error('Export models by their CASL subject names.');
  }
  if (schema.migration !== undefined && typeof schema.migration !== 'string') {
    throw new Error('The SQLite migration must be a SQL string.');
  }
  return schema;
}

function migrate(db: Database, source: string) {
  for (const statement of db.iterateStatements(source)) {
    db.run(statement.getSQL());
  }
}

function objectionQueries(knex: Knex, models: Map<string, typeof ObjectionModel>, db: Database): RecordQueries {
  function builder(model: Model) {
    const Native = models.get(model.name);
    if (Native && Native.tableName === model.table) return Native.query(knex);
    // Reopen without executing the saved JavaScript. These are the persisted model's physical columns and identity.
    class SavedModel extends ObjectionModel {
      static tableName = model.table;
      static idColumn = model.key.map(key => model.fields.find(field => field.name === key)!.column);
    }
    return SavedModel.query(knex);
  }
  // Pass UCAST's bound parameters to SQLite unchanged. Knex compiles the model operation and identifier quoting.
  const result = (query: Knex.QueryBuilder, filter?: Filter, filterBeforeBindings = false) => {
    const statement = query.toSQL();
    const params = statement.bindings as SqlValue[];
    const scoped = filter?.params ?? [];
    return rows<RecordData>(db, statement.sql, filterBeforeBindings ? [...scoped, ...params] : [...params, ...scoped]);
  };
  return {
    async list(model, filter, single) {
      const qry = builder(model).select(knex.raw(selectFields(model))).whereRaw(filter.sql);
      if (single) qry.limit(2);
      return result(qry.toKnexQuery(), filter, true);
    },
    async insert(model, values) {
      return result(builder(model).insert(Object.fromEntries(values)).returning(knex.raw(selectFields(model))).toKnexQuery());
    },
    async update(model, values, filter) {
      return result(builder(model).patch(Object.fromEntries(values)).whereRaw(filter.sql)
        .returning(knex.raw(selectFields(model))).toKnexQuery(), filter);
    },
    async delete(model, filter) {
      result(builder(model).delete().whereRaw(filter.sql).toKnexQuery(), filter);
      return db.getRowsModified();
    },
  };
}

function suppliedDatabase(sqlite: SqlJsStatic, db: Database): SqlJsStatic {
  return { ...sqlite, Database: function () { return db; } as unknown as SqlJsStatic['Database'] };
}

type Callback = (this: { changes: number; lastID: number }, error: Error | null, result?: RecordData[]) => void;

// Sequelize and Knex accept the callback-style sqlite3 connection. All calls still use the same sql.js handle.
function sqlite3Module(db: Database) {
  return {
    OPEN_READWRITE: 2,
    OPEN_CREATE: 4,
    Database: class {
      filename = ':memory:';

      constructor(_filename: string, _mode: number, done: (error?: Error) => void) {
        queueMicrotask(() => done());
      }

      serialize(work: () => void) { work(); }

      all(source: string, params: SqlValue[] | Callback, done?: Callback) {
        return this.execute(source, params, done);
      }

      run(source: string, params?: SqlValue[] | Callback, done?: Callback) {
        return this.execute(source, params, done);
      }

      private execute(source: string, params?: SqlValue[] | Callback, done?: Callback) {
        const callback = typeof params === 'function' ? params : done;
        const values = typeof params === 'function' ? undefined : params;
        try {
          const result = rows<RecordData>(db, source, values);
          const changes = db.getRowsModified();
          const lastID = /^\s*INSERT\b/i.test(source)
            ? rows<{ id: number }>(db, 'SELECT last_insert_rowid() AS id')[0].id : 0;
          callback?.call({ changes, lastID }, null, result);
        } catch (error) {
          if (!callback) throw error;
          callback.call({ changes: 0, lastID: 0 }, error instanceof Error ? error : new Error(String(error)));
        }
        return this;
      }

      close(done?: () => void) { done?.(); }
    },
  };
}

export async function connectOrm(
  sqlite: SqlJsStatic, orm: Orm, trace: ExecutionTrace, data?: Uint8Array, source?: string,
): Promise<OrmConnection & { mappings: Mapping[] }> {
  const db = new sqlite.Database(data);
  observeSqlite(db, trace);
  db.run('PRAGMA foreign_keys = ON');
  let dispose: (() => Promise<void>) | undefined;
  try {
    const mappings: Mapping[] = [];
    let query: OrmConnection['query'];
    let records: RecordQueries | undefined;
    switch (orm) {
      case 'drizzle': {
        const connection = drizzle(db);
        const User = drizzleSchema.sqliteTable('users', {
          id: drizzleSchema.text('id').primaryKey(),
          name: drizzleSchema.text('name').notNull(),
          role: drizzleSchema.text('role').notNull(),
          tenantId: drizzleSchema.text('tenantId').notNull(),
        });
        query = async (statement, params = []) => {
          const bound = [];
          // Generated statements quote identifiers. Split placeholders outside those identifiers.
          const pieces = statement.split(/("(?:[^"]|"")*"|\?)/);
          let index = 0;
          for (const piece of pieces) bound.push(piece === '?' ? sql`${params[index++]}` : sql.raw(piece));
          return connection.all<RecordData>(sql.join(bound));
        };
        if (source !== undefined) {
          const schema = readSchema(source, { ...drizzleSchema, sql, User });
          if (schema.migration !== undefined) migrate(db, schema.migration);
          else createDrizzleSchema(db, Object.values(schema.models));
          for (const [name, model] of Object.entries(schema.models)) {
            const view = is(model, drizzleSchema.SQLiteView);
            if (!view && !is(model, drizzleSchema.SQLiteTable)) throw new Error(`${name} must be a Drizzle SQLite table or view.`);
            const fields: Record<string, string> = Object.create(null);
            const types: Record<string, Field['type']> = Object.create(null);
            const columns = view ? drizzleSchema.getViewConfig(model).selectedFields : getTableColumns(model);
            for (const [field, column] of Object.entries(columns)) {
              if (column && typeof column === 'object' && 'dataType' in column && 'name' in column) {
                fields[field] = String(column.name);
                if (column.dataType === 'boolean' || column.dataType === 'json') types[field] = column.dataType;
              }
            }
            mappings.push({
              name, table: view ? drizzleSchema.getViewConfig(model).name : getTableName(model),
              ...(view ? {} : { fields }), types,
            });
          }
        }
        break;
      }
      case 'typeorm': {
        const User = new typeorm.EntitySchema({
          name: 'User',
          tableName: 'users',
          synchronize: false,
          columns: {
            id: { type: 'text', primary: true },
            name: { type: 'text' }, role: { type: 'text' }, tenantId: { type: 'text' },
          },
        });
        const schema = source === undefined ? undefined : readSchema(source, { ...typeorm, User });
        const connection = new typeorm.DataSource({
          type: 'sqljs', driver: suppliedDatabase(sqlite, db),
          entities: schema ? [...Object.values(schema.models), User] as NonNullable<typeorm.DataSourceOptions['entities']> : [],
        });
        await connection.initialize();
        dispose = () => connection.destroy();
        query = (statement, params) => connection.query(statement, params);
        if (schema) {
          if (schema.migration !== undefined) migrate(db, schema.migration);
          else await connection.synchronize();
          for (const [name, model] of Object.entries(schema.models)) {
            const meta = connection.getMetadata(model as typeorm.EntitySchema);
            mappings.push({
              name, table: meta.tableName,
              fields: Object.fromEntries(meta.columns.map(column => [column.propertyName, column.databaseName])),
              key: meta.primaryColumns.map(column => column.databaseName),
              relationNames: Object.fromEntries(meta.relations.flatMap(relation =>
                relation.joinColumns[0] ? [[relation.joinColumns[0].databaseName, relation.propertyName]] : [])),
            });
          }
        }
        break;
      }
      case 'mikro': {
        const User = new EntitySchema({
          name: 'User', tableName: 'users', properties: {
            id: { type: 'text', primary: true },
            name: { type: 'text' },
            role: { type: 'text' },
            tenantId: { type: 'text', fieldName: 'tenantId' },
          },
        });
        const schema = source === undefined ? undefined : readSchema(source, { EntitySchema, defineEntity, User });
        const connection = await MikroORM.init({
          entities: schema ? [...Object.values(schema.models), User] as EntitySchema[] : [],
          discovery: { warnWhenNoEntities: false },
          driverOptions: { sqlJs: suppliedDatabase(sqlite, db) },
        });
        dispose = () => connection.close(true);
        const client = connection.em.getConnection().getClient();
        query = async (statement, params = []) =>
          (await client.executeQuery<RecordData>(CompiledQuery.raw(statement, params))).rows;
        if (schema) {
          if (schema.migration !== undefined) migrate(db, schema.migration);
          else await connection.schema.create({});
          for (const [name, model] of Object.entries(schema.models)) {
            const meta = connection.getMetadata(model as EntitySchema);
            const columns = meta.props.filter(prop => prop.persist !== false && prop.fieldNames?.length);
            mappings.push({
              name, table: meta.tableName,
              fields: Object.fromEntries(columns.flatMap(prop => prop.fieldNames.map(column =>
                [prop.kind === 'scalar' && prop.fieldNames.length === 1 ? prop.name : column, column]))),
              key: meta.getPrimaryProps().flatMap(prop => prop.fieldNames),
              types: Object.fromEntries(columns.flatMap<[string, Field['type']]>(prop => {
                if (prop.fieldNames.length !== 1 || prop.kind !== 'scalar') return [];
                const type = prop.type.toLowerCase();
                if (type === 'boolean' || type === 'booleantype') return [[prop.name, 'boolean']];
                if (type === 'json' || type === 'jsontype' || type === 'object') return [[prop.name, 'json']];
                return [];
              })),
              relationNames: Object.fromEntries(columns.filter(prop => prop.kind === 'm:1' || prop.kind === '1:1')
                .map(prop => [prop.fieldNames[0], prop.name])),
            });
          }
        }
        break;
      }
      case 'sequelize': {
        const sequelize = new Sequelize({ dialect: 'sqlite', dialectModule: sqlite3Module(db), logging: false });
        const User = sequelize.define('User', {
          id: { type: DataTypes.TEXT, primaryKey: true, allowNull: false },
          name: { type: DataTypes.TEXT, allowNull: false },
          role: { type: DataTypes.TEXT, allowNull: false },
          tenantId: { type: DataTypes.TEXT, allowNull: false },
        }, { tableName: 'users', timestamps: false });
        dispose = () => sequelize.close();
        query = async (statement, params = []) => {
          // The dialect uses SQLite named bindings through Sequelize's public query interface.
          let index = 0;
          const bound = statement.replace(/"(?:[^"]|"")*"|\?/g, token => token === '?' ? `$${++index}` : token);
          const [result] = await sequelize.query(bound, { bind: params, type: QueryTypes.RAW });
          return Array.isArray(result) ? result as RecordData[] : [];
        };
        if (source !== undefined) {
          const schema = readSchema(source, { sequelize, DataTypes, Model: SequelizeModel, Sequelize, User });
          if (schema.migration !== undefined) migrate(db, schema.migration);
          else await sequelize.sync();
          for (const [name, model] of Object.entries(schema.models)) {
            if (typeof model !== 'function' || !(model.prototype instanceof SequelizeModel)) {
              throw new Error(`${name} must be a Sequelize model.`);
            }
            const mapped = model as ModelStatic<SequelizeModel>;
            const attributes = mapped.getAttributes();
            mappings.push({
              name, table: String(mapped.getTableName()),
              fields: Object.fromEntries(Object.entries(attributes)
                .filter(([, attribute]) => !(attribute.type instanceof DataTypes.VIRTUAL))
                .map(([field, attribute]) => [field, attribute.field ?? field])),
              key: mapped.primaryKeyAttributes.map(field => attributes[field].field ?? field),
              relationNames: Object.fromEntries(Object.values(mapped.associations).filter(item => item.associationType === 'BelongsTo')
                .map(item => [attributes[item.foreignKey]?.field ?? item.foreignKey, item.as])),
            });
          }
        }
        break;
      }
      case 'objection': {
        const knex = knexFactory({ client: 'sqlite3', useNullAsDefault: true });
        class User extends ObjectionModel {
          static tableName = 'users';
          static idColumn = 'id';
        }
        const connection = new (sqlite3Module(db).Database)(':memory:', 0, () => undefined);
        dispose = () => knex.destroy();
        query = (statement, params = []) => knex.raw(statement, params as Knex.RawBinding[]).connection(connection);
        const native = new Map<string, typeof ObjectionModel>();
        records = objectionQueries(knex, native, db);
        if (source !== undefined) {
          const schema = readSchema(source, { Model: ObjectionModel, knex, User });
          if (schema.migration === undefined) throw new Error('Provide the SQLite migration for the Objection models.');
          migrate(db, schema.migration);
          for (const [name, model] of Object.entries(schema.models)) {
            if (typeof model !== 'function' || !(model.prototype instanceof ObjectionModel)) {
              throw new Error(`${name} must be an Objection model.`);
            }
            const mapped = model as typeof ObjectionModel;
            native.set(name, mapped);
            const key = typeof mapped.idColumn === 'string' ? [mapped.idColumn] : [...(mapped.idColumn ?? [])];
            const relations = typeof mapped.relationMappings === 'function' ? mapped.relationMappings() : mapped.relationMappings;
            mappings.push({
              name, table: mapped.tableName, key,
              relationNames: Object.fromEntries(Object.entries(relations ?? {}).flatMap(([relation, item]) =>
                item.relation === ObjectionModel.BelongsToOneRelation && typeof item.join.from === 'string'
                  ? [[item.join.from.split('.').at(-1), relation]] : [])),
            });
          }
        }
        break;
      }
    }
    return {
      db, query, records, mappings,
      async close() {
        try { await dispose?.(); } finally { db.close(); }
      },
    };
  } catch (error) {
    try { await dispose?.(); } finally { db.close(); }
    throw error;
  }
}
