import { openTemporaryDatabase, type DbAdapter } from "../src/api/infra/db/createDbAdapter";
import { EntitySchemaRepository, type EntitySchemaSeeds } from "../src/api/infra/repositories/EntitySchemaRepository";
import { success } from "../src/api/domain/result";
import { EntitySchemaService } from "../src/api/app/services/EntitySchemaService";
import type { SessionStoreValues } from "../src/api/app/SessionStoreValues";
import { SessionStore } from "../src/api/infra/SessionStore";

export function createEntitySchemaService(
  db: DbAdapter,
  store = new SessionStore<SessionStoreValues>({
    policySources: 1,
    abilityFactories: 1,
    entitySchemas: 1,
  }),
) {
  return new EntitySchemaService(db, store);
}

export async function createPostgresDb(sql: string, seeds: EntitySchemaSeeds) {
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
