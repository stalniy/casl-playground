import type { AnyAbility } from "@casl/ability";
import type { Identity } from "../../app/domain";
import { traceAuthorization } from "../app/traceAuthorization";
import { entitiesService as createEntitiesService } from "../app/services/entitiesService";
import { PolicyService } from "../app/services/PolicyService";
import type { SessionService, SessionServices } from "../app/services/SessionService";
import type { EntitySchema } from "../domain/EntitySchema";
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
      work(requestServices(c, services)));
  }

  function useAuthorized<T>(
    c: ApiContext,
    work: (services: AuthorizedRequestServices) =>
      Result<T, DomainError> | Promise<Result<T, DomainError>>,
  ) {
    return sessions.useResult(c.get("session"), async (sessionServices) => {
      const services = requestServices(c, sessionServices);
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

function requestServices(
  c: ApiContext,
  services: SessionServices,
) {
  const { store, db } = services;
  const trace = c.env.trace;
  const dbAdapter = db.withTrace(trace);

  const usersRepo = new UserRepository(dbAdapter);
  const policyRepository = new PolicyRepository(dbAdapter);
  return {
    ...services,
    db: dbAdapter,
    usersRepo,
    policy: new PolicyService(policyRepository, store),
  };
}

type RequestServices = ReturnType<typeof requestServices>;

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
  const { db } = services;

  let ability: AnyAbility | undefined;
  let entityServices: {
    entitySchema: EntitySchema;
    entities: ReturnType<typeof createEntitiesService>;
  } | undefined;

  const di = {
    ...services,
    effectivePolicy,
    get ability() {
      ability ??= effectivePolicy.createAbility(user);
      return ability;
    },
    async loadEntities() {
      if (entityServices) return entityServices;
      const entitySchema = await services.entitySchemaService.load();
      entityServices ??= {
        entitySchema,
        entities: createEntitiesService(
          new EntityRepository(db, entitySchema, user),
          entitySchema,
          di.ability,
          traceAuthorization(scenario.id, c.env.trace, entitySchema),
        ),
      };
      return entityServices;
    },
  };

  return di;
}
type AuthorizedRequestServices = Awaited<ReturnType<typeof authorizedRequestServices>>;
