import type { AnyAbility } from "@casl/ability";
import { HTTPException } from "hono/http-exception";
import type { Identity } from "../app/domain";
import { compileEditedAbility } from "../auth/edited-ability";
import { createDbAdapter } from "./db/createDbAdapter";
import { exportDatabase } from "./db/schema";
import { introspect } from "./db/model";
import type { DatabaseSessions } from "./db/session-store";
import { traceAuthorization } from "./services/authorization";
import type { ApiContext } from "./context";
import { policyService } from "./services/policy";
import { entitiesService } from "./services/entities";
import { success, type Result } from "./services/result";
import { userDirectoryService } from "./services/user-directory";

type RequestServices = {
  ability: AnyAbility;
  user: Identity;
  entities: ReturnType<typeof entitiesService>;
  db: import("sql.js").Database;
  users: ReturnType<typeof userDirectoryService>;
  policy: ReturnType<typeof policyService>;
  exportSnapshot: () => Result<Uint8Array>;
};

const statusByError = { invalid: 400, forbidden: 403, conflict: 409 } as const;

function unwrap<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  throw new HTTPException(statusByError[result.value.kind], { message: result.value.message });
}

export function bindSession(sessions: DatabaseSessions) {
  return function use<T>(c: ApiContext, work: (services: RequestServices) => Result<T>) {
    const scenario = c.get("scenario");
    return sessions.use(c.get("session"), scenario, (db, commit) => {
      const trace = c.env.trace;
      const q = createDbAdapter(db, trace.sql, statement =>
        trace.steps.push({ kind: "sql", statement }));
      const model = introspect(db);
      const users = userDirectoryService(q, scenario.id, commit);
      const requested = c.get("identity");
      const identity = users.findIdentity(requested);
      trace.steps.push({ kind: "identity", requested, user: identity.ok ? identity.value : null });
      const control = ["/users", "/model", "/ability"].some(path => c.req.path.endsWith(path));
      const user = identity.ok ? identity.value : control ? users.listUsers()[0] : undefined;
      if (!user)
        throw new HTTPException(400, {
          message: control ? "A scenario needs at least one User." : "Unknown simulated identity.",
        });

      const policy = policyService(db, q, scenario.id, commit, users.listUsers, model);
      const defineAbility = policy.source
        ? compileEditedAbility(policy.source, scenario.id)
        : scenario.ability;
      const ability = defineAbility(user);
      const authorization = traceAuthorization(scenario.id, trace, model);

      return unwrap(
        work({
          ability,
          user,
          entities: entitiesService(db, q, model, authorization, ability, user, commit),
          db,
          users,
          policy,
          exportSnapshot: () => success(exportDatabase(db)),
        }),
      );
    });
  };
}

export type UseSession = ReturnType<typeof bindSession>;
