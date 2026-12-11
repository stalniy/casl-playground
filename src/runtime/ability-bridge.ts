import { evaluationDeadline, EvaluationError, type EvaluateAbility } from "../auth/evaluation";
import { abilityFromRules } from "../auth/validated-rules";
import { executionMessage } from "./ability-execution";

export function requestEvaluator(
  worker: ServiceWorkerGlobalScope,
  clientId: string,
  apiBase: string,
  signal: AbortSignal,
): EvaluateAbility {
  return (source, scenario, user, cacheKey) => new Promise((resolve, reject) => {
    const deadline = performance.now() + evaluationDeadline;
    const id = crypto.randomUUID();
    const channel = new MessageChannel();
    let done = false;
    const finish = (error?: Error, rules?: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(clientCheck);
      signal.removeEventListener("abort", cancel);
      channel.port1.postMessage({ cancel: true });
      channel.port1.onmessage = null;
      channel.port1.onmessageerror = null;
      channel.port1.close();
      channel.port2.close();
      if (error) reject(error);
      else {
        try {
          const ability = abilityFromRules(rules, scenario);
          if (performance.now() >= deadline)
            throw new EvaluationError("evaluation_timeout", "Ability evaluation exceeded 2,000 ms.");
          resolve(ability);
        }
        catch (failure) { reject(EvaluationError.from(failure)); }
      }
    };
    const cancel = () => finish(new EvaluationError("worker_unavailable", "The requesting client is unavailable."));
    const timer = setTimeout(() => finish(new EvaluationError("evaluation_timeout", "Ability evaluation exceeded 2,000 ms.")), evaluationDeadline);
    const clientCheck = setInterval(() => {
      void worker.clients.get(clientId).then((client) => {
        if (!client) cancel();
      }, cancel);
    }, 100);
    signal.addEventListener("abort", cancel, { once: true });
    channel.port1.onmessage = ({ data }) => {
      if (performance.now() >= deadline)
        return finish(new EvaluationError("evaluation_timeout", "Ability evaluation exceeded 2,000 ms."));
      if (data?.id !== id) return cancel();
      if (data.error) {
        const code = ["invalid_source", "invalid_rules", "evaluation_timeout", "worker_unavailable"].includes(data.code)
          ? data.code
          : "worker_unavailable";
        finish(new EvaluationError(code, String(data.error)));
      }
      else finish(undefined, data.rules);
    };
    channel.port1.onmessageerror = cancel;
    if (!clientId || signal.aborted) return cancel();
    void worker.clients.get(clientId).then((client) => {
      if (done) return;
      if (!client) return cancel();
      client.postMessage(
        {
          type: executionMessage,
          id,
          source,
          scenario,
          user: structuredClone(user),
          apiBase,
          cacheKey,
        },
        [channel.port2],
      );
    }).catch(cancel);
  });
}
