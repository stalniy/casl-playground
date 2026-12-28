import type { Identity } from "../../app/domain";
import { failure, success, type DomainError, type Result } from "../domain/result";
import type { ApiContext } from "./context";
import type { DbAdapter } from "../infra/db/createDbAdapter";
import { EntityRepository } from "../infra/repositories/EntityRepository";
import type { SessionCache } from "../app/session-cache";
import type { SessionService } from "../app/services/sessionService";
import { traceAuthorization } from "../app/authorization";
import { entitiesService as createEntitiesService } from "../app/services/entitiesService";
import { policyService } from "../app/services/policyService";
import { UserRepository } from "../infra/repositories/UserRepository";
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
      const user = await loadActingUser(c, services.usersRepo);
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
    usersRepo: new UserRepository(dbAdapter),
    policy: policyService(dbAdapter.query, cache),
  };
}

type RequestServices = Awaited<ReturnType<typeof requestServices>>;

async function loadActingUser(c: ApiContext, users: RequestServices["usersRepo"]) {
  const currentUserId = c.get("identity");
  const user = await users.find(currentUserId);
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
