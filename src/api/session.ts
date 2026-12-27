import type { PGlite, Transaction } from "@electric-sql/pglite";
import { Ability, createMongoAbility } from "@casl/ability";
import { failure, success, type DomainError, type Result } from "./result";
import type { ApiContext } from "./context";
import { createDbAdapter } from "./db/createDbAdapter";
import { entityRepository } from "./repositories/entity-repository";
import { findEntitySchema } from "./repositories/entity-schema-repository";
import type { SessionCache } from "./services/session-cache";
import type { PostgresSessions } from "./db/postgres-sessions";
import { traceAuthorization } from "./services/authorization";
import { entitiesService } from "./services/entities";
import { policyService } from "./services/policy";
import { usersService } from "./services/users";

async function requestServices(
  c: ApiContext,
  db: Transaction,
  database: PGlite,
  cache: SessionCache,
  requireUser: boolean,
) {
  const trace = c.env.trace;
  const dbAdapter = createDbAdapter(db, trace, database);
  if (!cache.entitySchema) {
    const schema = await findEntitySchema(db);
    if (!schema.ok) throw new Error(schema.error.message);
    cache.entitySchema = schema.value;
  }
  const users = usersService(dbAdapter.query);
  const currentUserId = c.get("identity");
  const user = await users.get(currentUserId);

  trace.steps.push({ kind: "identity", requested: currentUserId, user: user ?? null });
  if (!user && requireUser) return failure("invalid", "Unknown simulated identity.");
  const scenario = c.get("scenario");
  const policy = policyService(dbAdapter.query, cache);
  await policy.load(scenario.id);
  const createAppAbility = cache.abilityFor(scenario);
  const ability = user
    ? createAppAbility(user)
    : scenario.id === "claims"
      ? new Ability<string>()
      : createMongoAbility();
  const auth = traceAuthorization(scenario.id, trace, cache.entitySchema);

  return success({
    dbAdapter,
    entitySchema: cache.entitySchema,
    policy,
    ability,
    users,
    entities: entitiesService(
      entityRepository(dbAdapter, cache.entitySchema, user),
      cache.entitySchema,
      ability,
      auth,
    ),
    auth,
  });
}

type RequestServices = Extract<Awaited<ReturnType<typeof requestServices>>, { ok: true }>["value"];

export function bindSession(sessions: PostgresSessions) {
  const bind = (requireUser: boolean) =>
    function use<T>(
      c: ApiContext,
      work: (services: RequestServices) => Result<T, DomainError> | Promise<Result<T, DomainError>>,
    ) {
      return sessions.useResult(c.get("session"), async (db, cache, database) => {
        const services = await requestServices(c, db, database, cache, requireUser);
        if (!services.ok) return services;
        return work(services.value);
      });
    };

  return { use: bind(false), useAuthorized: bind(true) };
}

export type UseSession = ReturnType<typeof bindSession>["use"];
