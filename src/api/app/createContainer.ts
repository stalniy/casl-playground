import type { DbAdapter } from "../infra/db/createDbAdapter";
import type { SessionStore } from "../infra/SessionStore";
import { EntitySchemaService } from "./services/EntitySchemaService";
import { EntityService } from "./services/EntityService";
import { PolicyService } from "./services/PolicyService";
import type { SessionStoreValues } from "./SessionStoreValues";
import type { ExecutionTrace } from "./trace";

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
    entitiesService: new EntityService(tracedDb.getRepository("Entity"), entitySchemaService),
  };
}

export type AppContainer = ReturnType<typeof createContainer>;
