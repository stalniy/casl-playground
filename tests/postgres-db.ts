import { openTemporaryDatabase } from "../src/api/infrastructure/db/createDbAdapter";
import { EntitySchemaRepository, type ModelSeeds } from "../src/api/infrastructure/repositories/EntitySchemaRepository";
import { success } from "../src/api/domain/result";

export async function createPostgresDb(sql: string, seeds: ModelSeeds) {
  const db = await openTemporaryDatabase();
  try {
    const result = await new EntitySchemaRepository(db).initializeEntitySchema(sql, seeds);
    if (result.ok) return success(db);
    await db.close();
    return result;
  }
  catch (error) {
    await db.close();
    throw error;
  }
}
