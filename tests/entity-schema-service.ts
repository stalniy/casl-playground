import { EntitySchemaService } from "../src/api/app/services/EntitySchemaService.ts";
import type { SessionStoreValues } from "../src/api/app/SessionStoreValues.ts";
import type { DbAdapter } from "../src/api/infra/db/createDbAdapter.ts";
import { SessionStore } from "../src/api/infra/SessionStore.ts";

export function createEntitySchemaService(
  db: DbAdapter,
  store = new SessionStore<SessionStoreValues>({
    abilityFactories: 1,
    entitySchemas: 1,
  }),
) {
  return new EntitySchemaService(db, store);
}
