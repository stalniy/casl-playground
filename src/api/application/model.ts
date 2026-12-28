import type { Identity } from "../../app/domain";
import { failure, success, type DomainError, type Result } from "../domain/result";
import { openTemporaryDatabase, type DbAdapter } from "../infrastructure/db/createDbAdapter";
import { EntitySchemaRepository, type ModelSeeds } from "../infrastructure/repositories/EntitySchemaRepository";
import { DEFAULT_READONLY_SCHEMA_SQL } from "../infrastructure/seeds/defaultEntitySchema";
import { generateSeeds } from "../infrastructure/seeds/generate-seeds";
import type { EntitySchema } from "../domain/EntitySchema";
import type { SessionService } from "./sessionService";
import { getSavedPolicies, restoreSavedPolicies } from "./policyService";

export async function getModel(db: DbAdapter, entitySchema: EntitySchema) {
  return success({
    ...entitySchema.toJSON(),
    ...await new EntitySchemaRepository(db).getModelMetadata(),
    readonlySql: DEFAULT_READONLY_SCHEMA_SQL,
  });
}

export async function validateModel(db: DbAdapter) {
  const model = await new EntitySchemaRepository(db).findEntitySchema();
  if (!model.ok) return model;
  const users = await db.query<Identity>("SELECT id, name, role, \"tenantId\" FROM users");
  const hasValidUsers = users.rows.some(user => /^[a-zA-Z0-9_-]{1,80}$/.test(user.id)
    && [user.name, user.role, user.tenantId].every(value => typeof value === "string" && value.trim()));
  if (!hasValidUsers) {
    return failure("invalid", "Provide at least one User with usable id, name, role, and tenantId.");
  }
  return model;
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

export function validateDraft(sql: string, seeds: ModelSeeds) {
  return withDraft(db => initializeModel(db, sql, seeds));
}

export function generateModelSeeds(sql: string) {
  return withDraft(db => db.transaction(async (tx) => {
    const repository = new EntitySchemaRepository(tx);
    const initialized = await repository.initializeEntitySchema(sql, {});
    if (!initialized.ok) return initialized;
    const schema = await repository.findEntitySchema();
    if (!schema.ok) return schema;
    return generateSeeds(schema.value);
  }));
}

export function initializeModel(db: DbAdapter, sql: string, seeds: ModelSeeds) {
  return db.transaction(async (tx) => {
    const initialized = await new EntitySchemaRepository(tx).initializeEntitySchema(sql, seeds);
    if (!initialized.ok) return initialized;
    return validateModel(tx);
  });
}

export function applyModel(
  sessions: SessionService,
  session: string,
  sql: string,
  seeds: ModelSeeds,
) {
  return sessions.replace(
    session,
    db => initializeModel(db, sql, seeds),
    async (candidate, previous) => {
      await restoreSavedPolicies(candidate.query, await getSavedPolicies(previous.query));
    },
  );
}
