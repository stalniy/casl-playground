import { failure, success } from "../../domain/result.ts";
import type { DbAdapter } from "../../infra/db/createDbAdapter.ts";
import type { EntitySchemaSeeds } from "../../infra/repositories/EntitySchemaRepository.ts";
import { DEFAULT_READONLY_SCHEMA_SQL } from "../../infra/seeds/defaultEntitySchema.ts";
import { generateSeeds } from "../../domain/seeds/generateSeeds.ts";
import { defaultSeeds } from "../../infra/seeds/defaultSeeds.ts";
import type { SessionStore } from "../../infra/SessionStore.ts";
import type { SessionStoreValues } from "../SessionStoreValues.ts";

export class EntitySchemaService {
  readonly #db: DbAdapter;
  readonly #store: SessionStore<SessionStoreValues>;

  constructor(db: DbAdapter, store: SessionStore<SessionStoreValues>) {
    this.#db = db;
    this.#store = store;
  }

  fork(db: DbAdapter): EntitySchemaService {
    return new EntitySchemaService(db, this.#store);
  }

  async load() {
    const cached = this.#store.get("entitySchemas", "active");
    if (cached) return cached;

    const pending = this.#db.getRepository("EntitySchema").findEntitySchema().then((result) => {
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

  validateSchema(sql: string, seeds: EntitySchemaSeeds) {
    return this.#db.withTemporary(db => initializeSchema(db, sql, seeds));
  }

  generateSeeds(sql: string) {
    return this.#db.withTemporary(async (db) => {
      const schema = await db.getRepository("EntitySchema").initializeAndFindEntitySchema(sql, {});
      if (!schema.ok) return schema;
      return generateSeeds(schema.value, defaultSeeds.users);
    });
  }

  async get() {
    const [schema, metadata] = await Promise.all([
      this.load(),
      this.#db.getRepository("EntitySchema").getEntitySchemaMetadata(),
    ]);
    return success({
      ...schema.toJSON(),
      ...metadata,
      readonlySql: DEFAULT_READONLY_SCHEMA_SQL,
    });
  }

  applySchema(sql: string, seeds: EntitySchemaSeeds, preservePolicies = true) {
    return this.#db.transaction(async (tx) => {
      await tx.getRepository("EntitySchema").resetSchema();
      const validated = await initializeSchema(tx, sql, seeds);
      if (!validated.ok) return validated;
      if (!preservePolicies) await tx.getRepository("Policy").clear();
      this.#store.delete("entitySchemas", "active");
      return validated;
    });
  }
}

async function initializeSchema(db: DbAdapter, sql: string, seeds: EntitySchemaSeeds) {
  const schema = await db.getRepository("EntitySchema").initializeAndFindEntitySchema(sql, seeds);
  if (!schema.ok) return schema;
  const identities = await db.getRepository("User").list();
  const hasValidUsers = identities.some(user => /^[a-zA-Z0-9_-]{1,80}$/.test(user.id)
    && [user.name, user.role, user.tenantId].every(value => typeof value === "string" && value.trim()));
  if (!hasValidUsers) {
    return failure("invalid", "Provide at least one User with usable id, name, role, and tenantId.");
  }
  return schema;
}
