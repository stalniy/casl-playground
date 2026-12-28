import type { Identity } from "../../app/domain";
import { failure, success, type DomainError, type Result } from "../domain/result";
import type { ApiContext } from "./context";
import type { DbAdapter } from "../infrastructure/db/createDbAdapter";
import { EntityRepository } from "../infrastructure/repositories/EntityRepository";
import type { SessionCache } from "../application/session-cache";
import type { SessionService } from "../application/sessionService";
import { traceAuthorization } from "../application/authorization";
import { entitiesService as createEntitiesService } from "../application/entitiesService";
import { policyService } from "../application/policyService";
import { usersService } from "../application/usersService";
import type { AnyAbility } from "@casl/ability";

export function bindSession(sessions: SessionService) {
  function use<T>(
    c: ApiContext,
    work: (services: RequestServices) => Result<T, DomainError> | Promise<Result<T, DomainError>>,
  ) {
    return sessions.useResult(c.get("session"), async (db, cache) =>
      work(await requestServices(c, db, cache)));
  }

  function useAuthorized<T>(
    c: ApiContext,
    work: (services: AuthorizedRequestServices) =>
      Result<T, DomainError> | Promise<Result<T, DomainError>>,
  ) {
    return sessions.useResult(c.get("session"), async (db, cache) => {
      const services = await requestServices(c, db, cache);
      const user = await loadActingUser(c, services.users);
      if (!user.ok) return user;
      const userDependentServices = await authorizedRequestServices(c, services, cache, user.value);
      return work(userDependentServices);
    });
  }

  return { use, useAuthorized };
}

export type UseSession = ReturnType<typeof bindSession>["use"];
export type UseAuthorizedSession = ReturnType<typeof bindSession>["useAuthorized"];

async function requestServices(
  c: ApiContext,
  db: DbAdapter,
  cache: SessionCache,
) {
  const trace = c.env.trace;
  const dbAdapter = db.withTrace(trace);
  return {
    dbAdapter,
    entitySchema: await cache.getEntitySchema(db),
    users: usersService(dbAdapter.query),
    policy: policyService(dbAdapter.query, cache),
  };
}

type RequestServices = Awaited<ReturnType<typeof requestServices>>;

async function loadActingUser(c: ApiContext, users: RequestServices["users"]) {
  const currentUserId = c.get("identity");
  const user = await users.get(currentUserId);
  c.env.trace.steps.push({ kind: "identity", requested: currentUserId, user: user ?? null });
  if (!user) return failure("invalid", "Unknown simulated identity.");
  return success(user);
}

async function authorizedRequestServices(
  c: ApiContext,
  services: RequestServices,
  cache: SessionCache,
  user: Identity,
) {
  const scenario = c.get("scenario");
  await services.policy.load(scenario.id);
  const { dbAdapter, entitySchema } = services;
  const auth = traceAuthorization(scenario.id, c.env.trace, entitySchema);

  let ability: AnyAbility | undefined;
  let entitiesService: ReturnType<typeof createEntitiesService> | undefined;

  const di = {
    ...services,
    auth,
    get ability() {
      ability ??= cache.abilityFor(scenario)(user);
      return ability;
    },
    get entities() {
      entitiesService ??= createEntitiesService(
        new EntityRepository(dbAdapter, entitySchema, user),
        entitySchema,
        di.ability,
        auth,
      );
      return entitiesService;
    },
  };

  return di;
}
type AuthorizedRequestServices = Awaited<ReturnType<typeof authorizedRequestServices>>;
