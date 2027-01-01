import { invalidInput } from "../domain/errors.ts";
import { AppContainer, createContainer } from "../app/createContainer.ts";
import { EntityAuthorizationService } from "../app/services/EntityAuthorizationService.ts";
import type { SessionService } from "../app/services/SessionService.ts";
import { ExecutionTrace } from "../app/trace.ts";
import { failure, success, type Result } from "../domain/result.ts";
import { UserRepository } from "../infra/repositories/UserRepository.ts";
import type { ApiContext } from "./context.ts";

export function bindSession(sessions: SessionService) {
  function use<R extends Result<unknown, unknown>>(
    c: ApiContext,
    work: (services: AppContainer) => R | Promise<R>,
  ) {
    return sessions.use(c.get("session"), async scope =>
      work(createContainer({ ...scope, trace: c.env.trace })));
  }

  function useAuthorized<R extends Result<unknown, unknown>>(
    c: ApiContext,
    work: (services: AuthorizedRequestServices) => R | Promise<R>,
  ) {
    return use(c, async (services) => {
      const userResult = await findActingUser(
        c.get("identity"),
        c.env.trace,
        services.db.getRepository("User"),
      );
      if (!userResult.ok) return userResult;

      const scenario = c.get("scenario");
      const effectivePolicy = await services.policyService.load(scenario.id);
      const entityAuthz = new EntityAuthorizationService(
        userResult.value,
        scenario.id,
        c.env.trace,
        effectivePolicy.createAbility,
      );
      return work({ ...services, effectivePolicy, entityAuthz });
    });
  }

  return { use, useAuthorized };
}

export type UseSession = ReturnType<typeof bindSession>["use"];
export type UseAuthorizedSession = ReturnType<typeof bindSession>["useAuthorized"];

type AuthorizedRequestServices = AppContainer & {
  effectivePolicy: Awaited<ReturnType<AppContainer["policyService"]["load"]>>;
  entityAuthz: EntityAuthorizationService;
};

async function findActingUser(userId: string, trace: ExecutionTrace, users: UserRepository) {
  const user = await users.find(userId);
  trace.steps.push({ kind: "identity", requested: userId, user: user ?? null });
  if (!user) return failure(invalidInput({ code: "unknown_identity", message: "Unknown simulated identity." }));
  return success(user);
}
