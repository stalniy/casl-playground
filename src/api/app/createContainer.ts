import type { DbAdapter } from "../infra/db/createDbAdapter.ts";
import type { SessionStore } from "../infra/SessionStore.ts";
import { EntitySchemaService } from "./services/EntitySchemaService.ts";
import { EntityService } from "./services/EntityService.ts";
import { PolicyService } from "./services/PolicyService.ts";
import type { SessionStoreValues } from "./SessionStoreValues.ts";
import type { ExecutionTrace } from "./trace.ts";

export function createContainer({ db, store, trace }: {
  db: DbAdapter;
  store: SessionStore<SessionStoreValues>;
  trace: ExecutionTrace;
}) {
  const tracedDb = db.withTrace(trace);
  const entitySchemaService = new EntitySchemaService(db, store);
  return {
    db: tracedDb,
    sessionStore: store,
    entitySchemaService,
    policyService: new PolicyService(tracedDb.getRepository("Policy"), store),
    entitiesService: new EntityService(tracedDb, entitySchemaService),
  };
}

export type AppContainer = ReturnType<typeof createContainer>;
