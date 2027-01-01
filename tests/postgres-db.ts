import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { inject } from "vitest";
import { createDbAdapter, type DbConnection } from "../src/api/infra/db/createDbAdapter.ts";
import { EntitySchemaRepository, type EntitySchemaSeeds } from "../src/api/infra/repositories/EntitySchemaRepository.ts";
import { success } from "../src/api/domain/result.ts";

let snapshot: Promise<Blob> | undefined;

export async function openTestDatabase(
  _session?: string,
  reportPersistence?: (persisted: boolean) => void,
): Promise<DbConnection> {
  snapshot ??= readFile(inject("blankDatabaseSnapshot")).then(bytes => new Blob([bytes]));
  const db = await PGlite.create({ loadDataDir: await snapshot });
  reportPersistence?.(false);
  return createDbAdapter(db, undefined, openTestDatabase);
}

export async function createPostgresDb(sql: string, seeds: EntitySchemaSeeds) {
  const db = await openTestDatabase();
  try {
    const result = await new EntitySchemaRepository(db).initializeAndFindEntitySchema(sql, seeds);
    if (result.ok) return success(db);
    await db.close();
    return result;
  }
  catch (error) {
    await db.close();
    throw error;
  }
}
