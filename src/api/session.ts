import { Ability, createMongoAbility } from "@casl/ability";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import { compileEditedAbility } from "../auth/edited-ability";
import type { ApiContext } from "./context";
import { createDbAdapter } from "./db/createDbAdapter";
import { introspectPostgres } from "./db/postgres-model";
import type { SessionCache } from "./db/session-cache";
import type { PostgresSessions } from "./db/postgres-sessions";
import { traceAuthorization } from "./services/authorization";
import { entityContext } from "./services/entity-context";
import { entitiesService } from "./services/entities";
import { policyService } from "./services/policy";
import { usersService } from "./services/users";

async function requestServices(
  c: ApiContext,
  db: Parameters<typeof createDbAdapter>[0],
  commit: () => void,
  cache: SessionCache,
) {
  const trace = c.env.trace;
  const dbAdapter = createDbAdapter(db, trace);
  cache.model ??= await introspectPostgres(db);
  const users = usersService(dbAdapter.query);
  const currentUserId = c.get("identity");
  const identity = await users.get(currentUserId);

  trace.steps.push({ kind: "identity", requested: currentUserId, user: identity ?? null });
  const control = ["/users", "/model", "/ability"].some(path => routePath(c).endsWith(path));
  const user = identity ?? (control ? (await users.list())[0] : undefined);
  if (!user) throw new HTTPException(400, { message: "Unknown simulated identity." });
  const scenario = c.get("scenario");
  const policyCache = cache.policy(scenario.id);
  const policy = await policyService(dbAdapter.query, scenario.id, commit, policyCache);
  const ability = control
    ? scenario.id === "claims"
      ? new Ability<string>()
      : createMongoAbility()
    : await policyCache.ability(user, () => policy.source !== null
        ? compileEditedAbility(policy.source)(user)
        : scenario.ability(user));
  const auth = traceAuthorization(scenario.id, trace, cache.model);

  return {
    db,
    query: dbAdapter.query,
    model: cache.model,
    policy,
    users,
    entities: entitiesService(entityContext(dbAdapter, cache.model, ability, auth), user, commit),
  };
}

type RequestServices = Awaited<ReturnType<typeof requestServices>>;

export function bindSession(sessions: PostgresSessions) {
  return function use<T>(c: ApiContext, work: (services: RequestServices) => T | Promise<T>) {
    return sessions.use(c.get("session"), async (db, commit, cache) =>
      work(await requestServices(c, db, commit, cache)));
  };
}

export type UseSession = ReturnType<typeof bindSession>;
