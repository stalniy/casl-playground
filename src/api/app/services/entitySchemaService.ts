import type { Identity } from "../../../app/domain";
import { failure, success, type DomainError, type Result } from "../../domain/result";
import { openTemporaryDatabase, type DbAdapter } from "../../infra/db/createDbAdapter";
import { EntitySchemaRepository, type EntitySchemaSeeds } from "../../infra/repositories/EntitySchemaRepository";
import { PolicyRepository } from "../../infra/repositories/PolicyRepository";
import { DEFAULT_READONLY_SCHEMA_SQL } from "../../infra/seeds/defaultEntitySchema";
import { generateSeeds } from "../../infra/seeds/generateSeeds";
import type { EntitySchema } from "../../domain/EntitySchema";
import type { SessionServices } from "./sessionService";

export async function getEntitySchema(db: DbAdapter, entitySchema: EntitySchema) {
  return success({
    ...entitySchema.toJSON(),
    ...await new EntitySchemaRepository(db).getEntitySchemaMetadata(),
    readonlySql: DEFAULT_READONLY_SCHEMA_SQL,
  });
}

export async function validateEntitySchema(db: DbAdapter) {
  const entitySchema = await new EntitySchemaRepository(db).findEntitySchema();
  if (!entitySchema.ok) return entitySchema;
  const users = await db.query<Identity>("SELECT id, name, role, \"tenantId\" FROM users");
  const hasValidUsers = users.rows.some(user => /^[a-zA-Z0-9_-]{1,80}$/.test(user.id)
    && [user.name, user.role, user.tenantId].every(value => typeof value === "string" && value.trim()));
  if (!hasValidUsers) {
    return failure("invalid", "Provide at least one User with usable id, name, role, and tenantId.");
  }
  return entitySchema;
}

async function withDraft<T>(work: (candidate: DbAdapter) => Promise<Result<T, DomainError>>) {
  const candidate = await openTemporaryDatabase();
  try {
    return await work(candidate);
  }
  finally {
    await candidate.close();
  }
}

export function validateDraft(sql: string, seeds: EntitySchemaSeeds) {
  return withDraft(db => initializeEntitySchema(db, sql, seeds));
}

export function generateEntitySchemaSeeds(sql: string) {
  return withDraft(db => db.transaction(async (tx) => {
    const repository = new EntitySchemaRepository(tx);
    const initialized = await repository.initializeEntitySchema(sql, {});
    if (!initialized.ok) return initialized;
    const schema = await repository.findEntitySchema();
    if (!schema.ok) return schema;
    return generateSeeds(schema.value);
  }));
}

export function initializeEntitySchema(db: DbAdapter, sql: string, seeds: EntitySchemaSeeds) {
  return db.transaction(async (tx) => {
    const initialized = await new EntitySchemaRepository(tx).initializeEntitySchema(sql, seeds);
    if (!initialized.ok) return initialized;
    return validateEntitySchema(tx);
  });
}

export async function applyEntitySchemaToSession(
  { db, cache, entitySchemaRepository }: SessionServices,
  sql: string,
  seeds: EntitySchemaSeeds,
  preservePolicies = true,
) {
  const policyRepository = new PolicyRepository(db);
  const policies = preservePolicies ? await policyRepository.list() : [];
  await entitySchemaRepository.resetSchema();
  const entitySchema = await initializeEntitySchema(db, sql, seeds);
  if (!entitySchema.ok) return entitySchema;
  await policyRepository.restore(policies);
  cache.clear();
  return entitySchema;
}
