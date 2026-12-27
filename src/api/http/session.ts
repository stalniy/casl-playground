import type { PGlite, Transaction } from "@electric-sql/pglite";
import type { Identity } from "../../app/domain";
import { failure, success, type DomainError, type Result } from "../domain/result";
import type { ApiContext } from "./context";
import { createDbAdapter } from "../infrastructure/db/createDbAdapter";
import { entityRepository } from "../infrastructure/repositories/entity-repository";
import { findEntitySchema } from "../infrastructure/repositories/entity-schema-repository";
import type { SessionCache } from "../infrastructure/session-cache";
import type { PostgresSessions } from "../infrastructure/db/postgres-sessions";
import { traceAuthorization } from "../application/authorization";
import { entitiesService as createEntitiesService } from "../application/entitiesService";
import { policyService } from "../application/policyService";
import { usersService } from "../application/usersService";
import type { AnyAbility } from "@casl/ability";

export function bindSession(sessions: PostgresSessions) {
  function use<T>(
    c: ApiContext,
    work: (services: RequestServices) => Result<T, DomainError> | Promise<Result<T, DomainError>>,
  ) {
    return sessions.useResult(c.get("session"), async (db, cache, database) =>
      work(await requestServices(c, db, database, cache)));
  }

  function useAuthorized<T>(
    c: ApiContext,
    work: (services: AuthorizedRequestServices) =>
      Result<T, DomainError> | Promise<Result<T, DomainError>>,
  ) {
    return sessions.useResult(c.get("session"), async (db, cache, database) => {
      const services = await requestServices(c, db, database, cache);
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
  db: Transaction,
  database: PGlite,
  cache: SessionCache,
) {
  const trace = c.env.trace;
  const dbAdapter = createDbAdapter(db, trace, database);
  if (!cache.entitySchema) {
    const schema = await findEntitySchema(db);
    if (!schema.ok) throw new Error(schema.error.message);
    cache.entitySchema = schema.value;
  }
  return {
    dbAdapter,
    entitySchema: cache.entitySchema,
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
        entityRepository(dbAdapter, entitySchema, user),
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
