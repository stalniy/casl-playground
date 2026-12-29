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
    entitySchemaService,
    policy: new PolicyService(tracedDb.getRepository("Policy"), store),
    entities: new EntityService(tracedDb.getRepository("Entity"), entitySchemaService, trace),
  };
}

export type AppContainer = ReturnType<typeof createContainer>;
