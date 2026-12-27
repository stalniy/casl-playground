import type { PGlite, Transaction } from "@electric-sql/pglite";
import type { Identity, ScenarioId } from "../../../app/domain";
import { createPostgresDb, initializePostgresDb } from "./postgres-schema";
import { findEntitySchema } from "../repositories/entity-schema-repository";
import { failure } from "../../domain/result";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "./input-error";

export async function validateModel(db: PGlite | Transaction) {
  const model = await findEntitySchema(db);
  if (!model.ok) return model;
  const users = await db.query<Identity>(
    "SELECT id, name, role, \"tenantId\" FROM users LIMIT 5",
  );
  const hasValidUsers = users.rows.length > 0
    && users.rows.some(user => !/^[a-zA-Z0-9_-]{1,80}$/.test(user.id)
      || [user.name, user.role, user.tenantId].every(value => typeof value === "string" && value.trim()));
  if (!hasValidUsers) {
    return failure("invalid", "Provide at least one User with usable id, name, role, and tenantId.");
  }
  return model;
}

export async function validateDraft(sql: string, seeds: Record<string, Record<string, unknown>[]>) {
  const candidate = await createPostgresDb(sql, seeds);
  if (!candidate.ok) return candidate;
  try {
    return await validateModel(candidate.value);
  }
  finally {
    await candidate.value.close();
  }
}

export async function initializeModel(
  db: PGlite,
  sql: string,
  seeds: Record<string, Record<string, unknown>[]>,
  policies: { scenario_id: ScenarioId; source: string }[],
) {
  let readyToCommit = false;
  const model = await db.transaction(async (tx) => {
    const initialized = await initializePostgresDb(tx, sql, seeds);
    const result = initialized.ok ? await validateModel(tx) : initialized;
    if (result.ok) {
      for (const { scenario_id, source } of policies) {
        await tx.query("INSERT INTO playground_policy (scenario_id, source) VALUES ($1, $2)", [scenario_id, source]);
      }
    }
    if (!result.ok) await tx.rollback();
    readyToCommit = result.ok;
    return result;
  }).catch((error) => {
    if (readyToCommit) {
      return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.constraintViolation);
    }
    throw error;
  });
  if (model.ok) await db.syncToFs();
  return model;
}
