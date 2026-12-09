import type { Database, SqlJsStatic } from 'sql.js';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { roles, type Identity, type ScenarioId, type UserDirectory } from '../../app/domain';
import type { SnapshotCatalog } from '../db/snapshots';
import { defaultConfig, rebacConfig } from '../../app/use-case/defaults';
import { policyAclType, presetPolicy } from '../../app/use-case/presets';
import { useCaseIdentities } from '../../app/use-case/types';
import type { ExecutionTrace } from '../trace';
import { describeModels, snapshotTable } from './models';
import { connectOrm, type OrmConnection } from './orms';
import { defaultPolicy } from '../../app/use-case/policy';
import { policySource, validatePolicy } from './policy';
import { problem } from './records';
import { seedDatabase } from './seeds';
import { quote, rows } from './sqlite';
import { provisionUsers, reconcileUsers, userMapping, userReferences } from './users';
import { ormNames, type UseCase, type UseCaseConfig } from '../../app/use-case/types';

const format = 1;
const metadataTable = quote(snapshotTable);
const identitySchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  role: z.enum(roles),
  tenantId: z.string().min(1),
});
export const configSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  orm: z.enum(Object.keys(ormNames) as [keyof typeof ormNames, ...(keyof typeof ormNames)[]]),
  source: z.string().min(1),
  seed: z.strictObject({ mode: z.enum(['generated', 'manual']), source: z.string() }),
});

const modelMapping = z.strictObject({
  name: z.string(), table: z.string(), key: z.array(z.string()),
  fields: z.record(z.string(), z.string()),
  types: z.record(z.string(), z.enum(['integer', 'number', 'boolean', 'text', 'blob', 'json', 'any'])),
  relationNames: z.record(z.string(), z.string()),
});

const metadataSchema = z.strictObject({
  revision: z.string(), config: configSchema, policy: z.string(), warnings: z.array(z.string()), mappings: z.array(modelMapping),
  relationshipApproach: z.enum(['denormalized', 'sql']).optional(),
});

type Metadata = z.infer<typeof metadataSchema>;
type Lock = <T>(key: string, work: () => Promise<T>) => Promise<T>;

function readMetadata(db: Database) {
  const [table] = rows(db, "SELECT name FROM sqlite_schema WHERE name = ? AND type = 'table'", [snapshotTable]);
  if (!table) throw new Error('This SQLite file has no CASL Playground use case metadata.');
  const [stored] = rows<{ format: number; metadata: string }>(db, `SELECT format, metadata FROM ${metadataTable} WHERE id = 1`);
  if (!stored) throw new Error('This SQLite file has no CASL Playground use case metadata.');
  if (stored.format !== format) throw new Error(`Unsupported use case snapshot format ${stored.format}.`);
  return metadataSchema.parse(JSON.parse(stored.metadata));
}

function metadataFor(useCase: UseCase): Metadata {
  return {
    revision: useCase.revision, config: useCase.config, policy: useCase.policy, warnings: useCase.warnings,
    relationshipApproach: useCase.relationshipApproach,
    mappings: useCase.models.map(model => ({
      name: model.name, table: model.table,
      key: model.key.map(key => model.fields.find(field => field.name === key)!.column),
      fields: Object.fromEntries(model.fields.map(field => [field.name, field.column])),
      types: Object.fromEntries(model.fields.map(field => [field.name, field.type])),
      relationNames: Object.fromEntries(model.relations.filter(relation => relation.cardinality !== 'many').map(relation => [
        model.fields.find(field => field.name === relation.fields[0])!.column, relation.name,
      ])),
    })),
  };
}

function restore(db: Database, id: string, metadata: Metadata): UseCase {
  const models = describeModels(db, metadata.mappings);
  const user = models.find(model => model.name === 'User');
  if (user) {
    user.operations = ['read'];
    user.reason = 'User records are managed by the session identity directory.';
  }
  return { id, models, config: metadata.config, policy: policySource(metadata.policy, models), warnings: metadata.warnings,
    revision: metadata.revision, relationshipApproach: metadata.relationshipApproach };
}

export class UseCases {
  readonly #pending = new Map<string, Promise<unknown>>();

  constructor(
    private readonly sqlite: () => Promise<SqlJsStatic>,
    private readonly snapshots: SnapshotCatalog,
    private readonly lock?: Lock,
  ) {}

  #prefix(session: string) { return `use-cases/${session}/`; }
  #identityKey(session: string) { return `use-case-identities/${session}/directory`; }

  async #publish(session: string, key: string, snapshot: Uint8Array, added: Identity[]) {
    if (!added.length) return this.#persist(key, snapshot);
    const identityKey = this.#identityKey(session);
    const priorDirectory = await this.snapshots.read(identityKey);
    const directory = await this.#readIdentityDirectory(session);
    const identityBytes = new TextEncoder().encode(JSON.stringify([...directory.users, ...added]));
    if (this.snapshots.writeMany) {
      await this.snapshots.writeMany([[key, snapshot], [identityKey, identityBytes]]);
      return;
    }
    try {
      await this.snapshots.write(identityKey, identityBytes);
      await this.#persist(key, snapshot);
    } catch (error) {
      // Restore the identity bytes if publishing the database fails.
      if (priorDirectory) await this.snapshots.write(identityKey, priorDirectory);
      else await this.snapshots.clear(identityKey);
      throw error;
    }
  }

  #newUsers(db: Database, directory: UserDirectory): Identity[] {
    const added = reconcileUsers(db, directory.users);
    const users = z.array(identitySchema).parse(added);
    userReferences(db);
    return users;
  }

  async #readIdentityDirectory(session: string): Promise<UserDirectory> {
    const data = await this.snapshots.read(this.#identityKey(session));
    const users = data
      ? z.array(identitySchema).parse(JSON.parse(new TextDecoder().decode(data)))
      : useCaseIdentities;
    return {
      users,
      tenants: [...new Set(useCaseIdentities.map(user => user.tenantId))],
    };
  }

  #serial<T>(session: string, id: string, work: (key: string) => Promise<T>) {
    const key = this.#prefix(session) + id;
    const run = () => this.lock ? this.lock(`casl-playground:${key}`, () => work(key)) : work(key);
    const previous = this.#pending.get(key);
    const next = previous ? previous.then(run, run) : run();
    this.#pending.set(key, next);
    const clear = () => { if (this.#pending.get(key) === next) this.#pending.delete(key); };
    void next.then(clear, clear);
    return next;
  }

  listUsers(session: string) {
    return this.#serial(session, 'identity-directory', () => this.#readIdentityDirectory(session));
  }

  findUser(session: string, id: string) {
    return this.listUsers(session).then(directory => directory.users.find(user => user.id === id));
  }

  createUser(session: string, data: Omit<Identity, 'id'>) {
    return this.#serial(session, 'identity-directory', async () => {
      const directory = await this.#readIdentityDirectory(session);
      if (!directory.tenants.includes(data.tenantId)) {
        throw new HTTPException(400, { message: 'Choose a tenant from this scenario.' });
      }
      const user = { id: crypto.randomUUID(), ...data };
      await this.snapshots.write(this.#identityKey(session), new TextEncoder().encode(
        JSON.stringify([...directory.users, user]),
      ));
      return user;
    });
  }

  #snapshot(connection: OrmConnection, useCase: UseCase, create = false) {
    if (create) connection.db.run(`CREATE TABLE ${metadataTable} (id INTEGER PRIMARY KEY CHECK(id = 1), format INTEGER NOT NULL, metadata TEXT NOT NULL)`);
    connection.db.run(`INSERT OR REPLACE INTO ${metadataTable} (id, format, metadata) VALUES (1, ?, ?)`,
      [format, JSON.stringify(metadataFor(useCase))]);
    return connection.db.export();
  }

  async #persist(key: string, bytes: Uint8Array) {
    try {
      await this.snapshots.write(key, bytes);
    } catch (error) {
      throw new HTTPException(500, {
        message: `IndexedDB could not save the use case. ${error instanceof Error ? error.message : String(error)}`,
        cause: error,
      });
    }
  }

  async #storage(key: string) {
    const bytes = await this.snapshots.read(key);
    if (!bytes) return problem(404, 'This use case is unavailable.');
    return bytes;
  }

  #inspect<T>(sqlite: SqlJsStatic, data: Uint8Array, work: (db: Database) => T) {
    const db = new sqlite.Database(data);
    try { return work(db); } finally { db.close(); }
  }

  async list(session: string) {
    const prefix = this.#prefix(session);
    const [sqlite, keys] = await Promise.all([this.sqlite(), this.snapshots.keys(prefix)]);
    return await Promise.all(keys.map(async key => {
      const id = key.slice(prefix.length);
      const data = await this.#storage(key);
      return this.#inspect(sqlite, data, db => ({ id, name: readMetadata(db).config.name }));
    }));
  }

  get(session: string, id: string) {
    return this.#serial(session, id, async key =>
      this.#inspect(await this.sqlite(), await this.#storage(key), db => restore(db, id, readMetadata(db))));
  }

  use<T>(session: string, id: string, trace: ExecutionTrace,
    work: (connection: OrmConnection, useCase: UseCase, save: () => void) => Promise<T>) {
    return this.#serial(session, id, async key => {
      const [sqlite, data, directory] = await Promise.all([this.sqlite(), this.#storage(key), this.listUsers(session)]);
      const metadata = this.#inspect(sqlite, data, readMetadata);
      const connection = await connectOrm(sqlite, metadata.config.orm, trace, data);
      let changed = false;
      let saved: Uint8Array | undefined;
      let result: T;
      try {
        if (metadata.mappings.some(mapping => mapping.name === 'User')) reconcileUsers(connection.db, directory.users);
        result = await work(connection, restore(connection.db, id, metadata), () => { changed = true; });
        if (changed) saved = connection.db.export();
      } finally {
        await connection.close();
      }
      if (saved) await this.#persist(key, saved);
      return result;
    });
  }

  policy(session: string, id: string, trace: ExecutionTrace, source?: string) {
    return this.#serial(session, id, async key => {
      const [sqlite, data] = await Promise.all([this.sqlite(), this.#storage(key)]);
      const directory = await this.listUsers(session);
      const metadata = this.#inspect(sqlite, data, readMetadata);
      const connection = await connectOrm(sqlite, metadata.config.orm, trace, data);
      let useCase: UseCase;
      let snapshot: Uint8Array;
      try {
        useCase = restore(connection.db, id, metadata);
        useCase.policy = source === undefined ? defaultPolicy(useCase.models)
          : validatePolicy(source, useCase.models, directory.users);
        const preset = policyAclType(useCase.policy);
        if (preset && preset !== 'rebac') useCase.relationshipApproach = undefined;
        if (preset === 'rebac' && useCase.models.some(model => model.name === 'ProjectMembership')) {
          useCase.relationshipApproach ??= 'denormalized';
        }
        useCase.revision = crypto.randomUUID();
        snapshot = this.#snapshot(connection, useCase);
      } finally {
        await connection.close();
      }
      await this.#persist(key, snapshot);
      return useCase;
    });
  }

  approach(session: string, id: string, trace: ExecutionTrace, approach: 'denormalized' | 'sql') {
    return this.#serial(session, id, async key => {
      const [sqlite, data] = await Promise.all([this.sqlite(), this.#storage(key)]);
      const metadata = this.#inspect(sqlite, data, readMetadata);
      const connection = await connectOrm(sqlite, metadata.config.orm, trace, data);
      let useCase: UseCase;
      let snapshot: Uint8Array;
      try {
        useCase = restore(connection.db, id, metadata);
        if (!useCase.relationshipApproach) return problem(409, 'Relationship approach applies only to a ReBAC use case.');
        useCase.relationshipApproach = approach;
        snapshot = this.#snapshot(connection, useCase);
      } finally {
        await connection.close();
      }
      await this.#persist(key, snapshot);
      return useCase;
    });
  }

  starter(session: string, trace: ExecutionTrace, preset: ScenarioId) {
    return this.apply(session, 'starter', preset === 'rebac' ? rebacConfig() : defaultConfig(), trace, { preset, openExisting: true });
  }

  apply(session: string, id: string, config: UseCaseConfig, trace: ExecutionTrace,
    options: { revision?: string; confirmed?: boolean; defaultPolicy?: boolean; policy?: string; preset?: ScenarioId; openExisting?: boolean }) {
    return this.#serial(session, id, async key => {
      const [sqlite, data] = await Promise.all([this.sqlite(), this.snapshots.read(key)]);
      const directory = await this.listUsers(session);
      const prior = data && this.#inspect(sqlite, data, readMetadata);
      if (prior && data && options.openExisting) return this.#inspect(sqlite, data, db => restore(db, id, prior));
      if (prior && (!options.confirmed || options.revision !== prior.revision)) {
        return problem(409, 'Applying this change rebuilds the database from the selected seeds. Reopen the current use case and confirm the replacement.');
      }
      if (!prior && options.revision) return problem(404, 'This use case is unavailable.');
      const connection = await connectOrm(sqlite, config.orm, trace, undefined, config.source);
      let useCase: UseCase;
      let snapshot: Uint8Array;
      try {
        connection.db.run('PRAGMA foreign_keys = ON');
        provisionUsers(connection.db, connection.mappings);
        const models = describeModels(connection.db, [...connection.mappings, userMapping]);
        const userModel = models.find(model => model.name === 'User')!;
        userModel.operations = ['read'];
        userModel.reason = 'User records are managed by the session identity directory.';
        const fallback = () => options.preset ? presetPolicy(options.preset, models) : defaultPolicy(models);
        const source = options.defaultPolicy ? fallback() : options.policy ?? prior?.policy ?? fallback();
        let policy: string;
        try {
          policy = validatePolicy(source, models, directory.users);
        } catch (error) {
          return problem(409, `The policy does not validate against the staged schema. ${error instanceof Error ? error.message : String(error)}`);
        }
        let seed = config.seed;
        if (seed.mode === 'manual') {
          const parsed = JSON.parse(seed.source) as Record<string, unknown>;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.hasOwn(parsed, 'User')) {
            if (!Array.isArray(parsed.User)) throw new Error('seed.User must be an array of users with explicit IDs.');
            for (const raw of parsed.User) {
              const user = identitySchema.parse(raw);
              const known = directory.users.find(candidate => candidate.id === user.id);
              if (known && JSON.stringify(known) !== JSON.stringify(user)) throw new Error(`Seed User ${user.id} conflicts with the session identity directory.`);
              if (!known) connection.db.run('INSERT INTO users (id, name, role, tenantId) VALUES (?, ?, ?, ?)',
                [user.id, user.name, user.role, user.tenantId]);
            }
            seed = { ...seed, source: JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([name]) => name !== 'User'))) };
          }
        }
        reconcileUsers(connection.db, directory.users);
        const warnings = await seedDatabase(connection, models, seed);
        userReferences(connection.db);
        useCase = { id, config, models, policy, warnings, revision: crypto.randomUUID(),
          relationshipApproach: policyAclType(policy) === 'rebac' && models.some(model => model.name === 'ProjectMembership')
            ? prior?.relationshipApproach ?? 'denormalized' : undefined };
        snapshot = this.#snapshot(connection, useCase, true);
      } finally {
        await connection.close();
      }
      const added = this.#inspect(sqlite, snapshot, db => this.#newUsers(db, directory));
      await this.#publish(session, key, snapshot, added);
      return useCase;
    });
  }

  export(session: string, id: string) {
    return this.#serial(session, id, async key => {
      const [data, directory, sqlite] = await Promise.all([this.#storage(key), this.listUsers(session), this.sqlite()]);
      const snapshot = this.#inspect(sqlite, data, db => {
        const metadata = readMetadata(db);
        if (metadata.mappings.some(mapping => mapping.name === 'User')) {
          reconcileUsers(db, directory.users);
          return db.export();
        }
        return data;
      });
      return snapshot;
    });
  }

  import(session: string, data: Uint8Array) {
    const id = crypto.randomUUID();
    return this.#serial(session, id, async key => {
      const sqlite = await this.sqlite();
      const directory = await this.listUsers(session);
      const useCase = this.#inspect(sqlite, data, db => {
        const [result] = rows<{ quick_check: string }>(db, 'PRAGMA quick_check');
        if (result?.quick_check !== 'ok') throw new Error(`Invalid SQLite database. ${result?.quick_check ?? 'Integrity check failed.'}`);
        const useCase = restore(db, id, readMetadata(db));
        const added = this.#newUsers(db, directory);
        validatePolicy(useCase.policy, useCase.models, [...directory.users, ...added]);
        return useCase;
      });
      // Opening the selected driver verifies this file can reopen before publishing it.
      const connection = await connectOrm(sqlite, useCase.config.orm, { authorization: [], steps: [], sql: [] }, data);
      const added = this.#newUsers(connection.db, directory);
      const snapshot = connection.db.export();
      await connection.close();
      await this.#publish(session, key, snapshot, added);
      return useCase;
    });
  }
}
