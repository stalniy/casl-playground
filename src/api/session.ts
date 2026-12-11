import { HTTPException } from "hono/http-exception";
import { unavailableEvaluator } from "../auth/evaluation";
import { abilityFromRules } from "../auth/validated-rules";
import type { Identity } from "../app/domain";
import type { ApiContext } from "./context";
import { createDbAdapter } from "./db/createDbAdapter";
import { introspectPostgres } from "./db/postgres-model";
import type { SessionCache } from "./db/session-cache";
import type { PostgresSessions } from "./db/postgres-sessions";
import { traceAuthorization } from "./services/authorization";
import { entityContext } from "./services/entity-context";
import { entitiesService } from "./services/entities";
import { policyService } from "./services/policy";

async function requestServices(
  c: ApiContext,
  db: Parameters<typeof createDbAdapter>[0],
  commit: () => void,
  cache: SessionCache,
) {
  const trace = c.env.trace;
  const adapter = createDbAdapter(db, trace);
  const { query } = adapter;
  const model = cache.model ??= await introspectPostgres(db);
  const users = (await query<Identity & Record<string, unknown>>(
    `SELECT id, name, role, "tenantId" FROM users ORDER BY id`,
  )).rows;
  const requested = c.get("identity");
  const identity = users.find(user => user.id === requested);
  trace.steps.push({ kind: "identity", requested, user: identity ?? null });
  const control = ["/users", "/model", "/ability"].some(path => c.req.routePath.endsWith(path));
  const user = identity ?? (control ? users[0] : undefined);
  if (!user) throw new HTTPException(400, { message: "Unknown simulated identity." });
  const scenario = c.get("scenario");
  const evaluator = c.env.evaluate ?? unavailableEvaluator;
  const evaluate: typeof evaluator = (source, scenario, user) =>
    evaluator(source, scenario, user, cache.id);
  const policy = await policyService(db, query, scenario.id, commit, users, model, evaluate, cache);
  const ability = control
    ? abilityFromRules([], scenario.id)
    : await cache.ability(user, () => policy.source !== null
        ? evaluate(policy.source, scenario.id, user)
        : scenario.ability(user));
  const auth = traceAuthorization(scenario.id, trace, model);
  return {
    db,
    query,
    model,
    policy,
    users,
    entities: entitiesService(entityContext(adapter, model, ability, auth), user, commit),
  };
}

type RequestServices = Awaited<ReturnType<typeof requestServices>>;

export function bindSession(sessions: PostgresSessions) {
  return function use<T>(c: ApiContext, work: (services: RequestServices) => T | Promise<T>) {
    return sessions.use(c.get("session"), c.get("scenario"), async (db, commit, cache) =>
      work(await requestServices(c, db, commit, cache)));
  };
}

export type UseSession = ReturnType<typeof bindSession>;
