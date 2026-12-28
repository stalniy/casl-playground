import type { AnyAbility } from "@casl/ability";
import type { Identity } from "../../app/domain";
import { EntityService, type EntityActor } from "../app/services/EntityService";
import { PolicyService } from "../app/services/PolicyService";
import type { SessionService, SessionServices } from "../app/services/SessionService";
import { failure, success, type DomainError, type Result } from "../domain/result";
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
  const actor: EntityActor = {
    identity: user,
    scenarioId: scenario.id,
    get ability() {
      ability ??= effectivePolicy.createAbility(user);
      return ability;
    },
  };

  return {
    ...services,
    effectivePolicy,
    actor,
    entities: new EntityService(db, services.entitySchemaService, c.env.trace),
  };
}
type AuthorizedRequestServices = Awaited<ReturnType<typeof authorizedRequestServices>>;
