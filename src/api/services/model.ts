import type { PGlite, Transaction } from "@electric-sql/pglite";
import type { Identity, ScenarioId } from "../../app/domain";
import { createPostgresDb, initializePostgresDb, quote } from "../db/postgres-schema";
import { findEntitySchema } from "../repositories/entity-schema-repository";
import { generateSeeds } from "./seeds/generate-seeds";
import { failure } from "../result";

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

export async function generateModelSeeds(sql: string) {
  const candidate = await createPostgresDb(sql, {});
  if (!candidate.ok) return candidate;
  try {
    const schema = await findEntitySchema(candidate.value);
    if (!schema.ok) return schema;
    return await generateSeeds(schema.value);
  }
  finally {
    await candidate.value.close();
  }
}

export async function replaceModel(
  tx: Transaction,
  sql: string,
  seeds: Record<string, Record<string, unknown>[]>,
  preservePolicies: boolean,
) {
  const policies = preservePolicies
    ? (await tx.query<{ scenario_id: ScenarioId; source: string }>(
        "SELECT scenario_id, source FROM playground_policy",
      )).rows
    : [];
  const schemas = await tx.query<{ nspname: string }>(`
    SELECT nspname FROM pg_namespace
    WHERE nspname NOT LIKE 'pg\\_%' ESCAPE '\\' AND nspname <> 'information_schema'
  `);
  for (const { nspname } of schemas.rows) {
    await tx.exec(`DROP SCHEMA ${quote(nspname)} CASCADE`);
  }
  await tx.exec("CREATE SCHEMA public AUTHORIZATION pg_database_owner; GRANT USAGE ON SCHEMA public TO PUBLIC; SET LOCAL search_path TO public;");
  const initialized = await initializePostgresDb(tx, sql, seeds);
  if (!initialized.ok) return initialized;
  const model = await validateModel(tx);
  if (!model.ok) return model;
  for (const { scenario_id, source } of policies) {
    await tx.query("INSERT INTO playground_policy (scenario_id, source) VALUES ($1, $2)", [scenario_id, source]);
  }
  return model;
}
