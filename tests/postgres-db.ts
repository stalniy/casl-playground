import { openTemporaryDatabase } from "../src/api/infrastructure/db/createDbAdapter";
import { initializeEntitySchema, type ModelSeeds } from "../src/api/infrastructure/repositories/entity-schema-repository";
import { success } from "../src/api/domain/result";

export async function createPostgresDb(sql: string, seeds: ModelSeeds) {
  const db = await openTemporaryDatabase();
  try {
    const result = await initializeEntitySchema(db, sql, seeds);
    if (result.ok) return success(db);
    await db.close();
    return result;
  }
  catch (error) {
    await db.close();
    throw error;
  }
}
