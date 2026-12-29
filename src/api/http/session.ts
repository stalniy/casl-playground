import type { AnyAbility } from "@casl/ability";
import { AppContainer, createContainer } from "../app/createContainer";
import type { EntityActor } from "../app/services/EntityService";
import type { SessionService } from "../app/services/SessionService";
import { failure, success, type DomainError, type Result } from "../domain/result";
import type { ApiContext } from "./context";
import { ExecutionTrace } from "../app/trace";
import { UserRepository } from "../infra/repositories/UserRepository";

type RequestWork<T> = (services: AppContainer) =>
  Result<T, DomainError> | Promise<Result<T, DomainError>>;

export function bindSession(sessions: SessionService) {
  function use<T>(c: ApiContext, work: RequestWork<T>) {
    return sessions.useResult(c.get("session"), async scope =>
      work(createContainer({ ...scope, trace: c.env.trace })));
  }

  function useAuthorized<T>(
    c: ApiContext,
    work: (services: AuthorizedRequestServices) =>
      Result<T, DomainError> | Promise<Result<T, DomainError>>,
  ) {
    return use(c, async (services) => {
      const userResult = await findActingUser(
        c.get("identity"),
        c.env.trace,
        services.db.getRepository("User"),
      );
      if (!userResult.ok) return userResult;

      const scenario = c.get("scenario");
      const effectivePolicy = await services.policy.load(scenario.id);
      let ability: AnyAbility | undefined;
      const actor: EntityActor = {
        identity: userResult.value,
        scenarioId: scenario.id,
        get ability() {
          ability ??= effectivePolicy.createAbility(userResult.value);
          return ability;
        },
      };
      return work({ ...services, effectivePolicy, actor });
    });
  }

  return { use, useAuthorized };
}

export type UseSession = ReturnType<typeof bindSession>["use"];
export type UseAuthorizedSession = ReturnType<typeof bindSession>["useAuthorized"];

type AuthorizedRequestServices = AppContainer & {
  effectivePolicy: Awaited<ReturnType<AppContainer["policy"]["load"]>>;
  actor: EntityActor;
};

async function findActingUser(userId: string, trace: ExecutionTrace, users: UserRepository) {
  const user = await users.find(userId);
  trace.steps.push({ kind: "identity", requested: userId, user: user ?? null });
  if (!user) return failure("invalid", "Unknown simulated identity.");
  return success(user);
}
