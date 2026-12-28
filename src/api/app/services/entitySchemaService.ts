import { failure, success } from "../../domain/result";
import type { EntitySchema } from "../../domain/EntitySchema";
import type { DbAdapter } from "../../infra/db/createDbAdapter";
import { EntitySchemaRepository, type EntitySchemaSeeds } from "../../infra/repositories/EntitySchemaRepository";
import { PolicyRepository } from "../../infra/repositories/PolicyRepository";
import { UserRepository } from "../../infra/repositories/UserRepository";
import { DEFAULT_READONLY_SCHEMA_SQL } from "../../infra/seeds/defaultEntitySchema";
import { generateSeeds } from "../../infra/seeds/generateSeeds";
import type { SessionStore, SessionStoreValues } from "../SessionStore";

export class EntitySchemaService {
  readonly #db: DbAdapter;
  readonly #repository: EntitySchemaRepository;
  readonly #users: UserRepository;
  readonly #policies: PolicyRepository;
  readonly #store: SessionStore<SessionStoreValues>;

  constructor(db: DbAdapter, store: SessionStore<SessionStoreValues>) {
    this.#db = db;
    this.#repository = new EntitySchemaRepository(db);
    this.#users = new UserRepository(db);
    this.#policies = new PolicyRepository(db);
    this.#store = store;
  }

  fork(db: DbAdapter) {
    return new EntitySchemaService(db, this.#store);
  }

  async load() {
    const cached = this.#store.get("entitySchemas", "active");
    if (cached) return cached;

    const pending = this.#repository.findEntitySchema().then((result) => {
      if (!result.ok) throw new Error("Cannot load entitySchema");
      return result.value;
    });
    this.#store.set("entitySchemas", "active", pending);

    try {
      const schema = await pending;
      if (this.#store.get("entitySchemas", "active") === pending) {
        this.#store.set("entitySchemas", "active", schema);
      }
      return schema;
    }
    catch (error) {
      if (this.#store.get("entitySchemas", "active") === pending) {
        this.#store.delete("entitySchemas", "active");
      }
      throw error;
    }
  }

  validateDraft(sql: string, seeds: EntitySchemaSeeds) {
    return this.#db.withTemporary(db =>
      this.fork(db).#initialize(sql, seeds));
  }

  generateSeeds(sql: string) {
    return this.#db.withTemporary(async (db) => {
      const draft = this.fork(db);
      const schema = await draft.#repository.initializeAndFindEntitySchema(sql, {});
      if (!schema.ok) return schema;
      return generateSeeds(schema.value);
    });
  }

  async #initialize(sql: string, seeds: EntitySchemaSeeds) {
    const schema = await this.#repository.initializeAndFindEntitySchema(sql, seeds);
    if (!schema.ok) return schema;
    const identities = await this.#users.list();
    const hasValidUsers = identities.some(user => /^[a-zA-Z0-9_-]{1,80}$/.test(user.id)
      && [user.name, user.role, user.tenantId].every(value => typeof value === "string" && value.trim()));
    if (!hasValidUsers) {
      return failure("invalid", "Provide at least one User with usable id, name, role, and tenantId.");
    }
    return schema;
  }

  async get() {
    const [schema, metadata] = await Promise.all([
      this.load(),
      this.#repository.getEntitySchemaMetadata()
    ]);
    return success({
      ...schema.toJSON(),
      ...metadata,
      readonlySql: DEFAULT_READONLY_SCHEMA_SQL,
    });
  }

  async applySchema(sql: string, seeds: EntitySchemaSeeds, preservePolicies = true) {
    const policies = preservePolicies ? await this.#policies.list() : [];
    await this.#repository.resetSchema();
    const validated = await this.#initialize(sql, seeds);
    if (!validated.ok) return validated;
    await this.#policies.restore(policies);
    this.#store.clear("policySources");
    this.#store.delete("entitySchemas", "active");
    return validated;
  }
}
