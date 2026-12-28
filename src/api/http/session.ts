import type { AnyAbility } from "@casl/ability";
import type { Identity } from "../../app/domain";
import { traceAuthorization } from "../app/traceAuthorization";
import { entitiesService as createEntitiesService } from "../app/services/entitiesService";
import { PolicyService } from "../app/services/PolicyService";
import type { SessionService, SessionServices } from "../app/services/SessionService";
import { failure, success, type DomainError, type Result } from "../domain/result";
import { EntityRepository } from "../infra/repositories/EntityRepository";
import { PolicyRepository } from "../infra/repositories/PolicyRepository";
import { UserRepository } from "../infra/repositories/UserRepository";
import type { ApiContext } from "./context";

export function bindSession(sessions: SessionService) {
  function use<T>(
    c: ApiContext,
    work: (services: RequestServices) => Result<T, DomainError> | Promise<Result<T, DomainError>>,
  ) {
    return sessions.useResult(c.get("session"), async services =>
      work(await requestServices(c, services)));
  }

  function useAuthorized<T>(
    c: ApiContext,
    work: (services: AuthorizedRequestServices) =>
      Result<T, DomainError> | Promise<Result<T, DomainError>>,
  ) {
    return sessions.useResult(c.get("session"), async (sessionServices) => {
      const services = await requestServices(c, sessionServices);
      const user = await loadActingUser(c, services.usersRepo);
      if (!user.ok) return user;
      const userDependentServices = await authorizedRequestServices(c, services, user.value);
      return work(userDependentServices);
    });
  }

  return { use, useAuthorized };
}

export type UseSession = ReturnType<typeof bindSession>["use"];
export type UseAuthorizedSession = ReturnType<typeof bindSession>["useAuthorized"];

async function requestServices(
  c: ApiContext,
  services: SessionServices,
) {
  const { store, db, entitySchemaRepository } = services;
  const trace = c.env.trace;
  const dbAdapter = db.withTrace(trace);
  // TODO: add caching. schema is bound to the current session
  const entitySchemaResult = await entitySchemaRepository.findEntitySchema();
  if (!entitySchemaResult.ok) throw new Error(`Cannot load entitySchema`);

  const usersRepo = new UserRepository(dbAdapter);
  const policyRepository = new PolicyRepository(dbAdapter);
  return {
    ...services,
    db: dbAdapter,
    entitySchema: entitySchemaResult.value,
    usersRepo,
    policy: new PolicyService(policyRepository, store),
    entitySchemaService: services.entitySchemaService.fork(dbAdapter),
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
  user: Identity,
) {
  const scenario = c.get("scenario");
  const effectivePolicy = await services.policy.load(scenario.id);
  const { db, entitySchema } = services;
  const auth = traceAuthorization(scenario.id, c.env.trace, entitySchema);

  let ability: AnyAbility | undefined;
  let entitiesService: ReturnType<typeof createEntitiesService> | undefined;

  const di = {
    ...services,
    auth,
    effectivePolicy,
    get ability() {
      ability ??= effectivePolicy.createAbility(user);
      return ability;
    },
    get entities() {
      entitiesService ??= createEntitiesService(
        new EntityRepository(db, entitySchema, user),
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
