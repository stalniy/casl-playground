import { EntitySchemaService } from "../src/api/app/services/EntitySchemaService";
import type { SessionStoreValues } from "../src/api/app/SessionStoreValues";
import type { DbAdapter } from "../src/api/infra/db/createDbAdapter";
import { SessionStore } from "../src/api/infra/SessionStore";

export function createEntitySchemaService(
  db: DbAdapter,
  store = new SessionStore<SessionStoreValues>({
    abilityFactories: 1,
    entitySchemas: 1,
  }),
) {
  return new EntitySchemaService(db, store);
}
