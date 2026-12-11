import type { Identity, ScenarioId } from "../app/domain";
import { evaluationDeadline, EvaluationError } from "../auth/evaluation";
import { abilityFromRules } from "../auth/validated-rules";

export const executionMessage = "casl-playground:evaluate";
export const executionPath = "/runtime/ability-worker.js";

export function executeAbility(
  source: string,
  scenario: ScenarioId,
  user: Identity,
  apiBase: string,
  signal?: AbortSignal,
) {
  return new Promise<unknown[]>((resolve, reject) => {
    const deadline = performance.now() + evaluationDeadline;
    let worker: Worker | undefined;
    const channel = new MessageChannel();
    let done = false;
    const finish = (error?: Error, rules?: unknown[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      window.removeEventListener("pagehide", cancel);
      if (worker) {
        worker.onerror = null;
        worker.terminate();
      }
      channel.port1.onmessage = null;
      channel.port1.onmessageerror = null;
      channel.port1.close();
      channel.port2.close();
      if (error) reject(error);
      else resolve(rules!);
    };
    const cancel = () => finish(new EvaluationError("worker_unavailable", "Ability evaluation was cancelled."));
    const timer = setTimeout(() => finish(new EvaluationError("evaluation_timeout", "Ability evaluation exceeded 2,000 ms.")), evaluationDeadline);
    signal?.addEventListener("abort", cancel, { once: true });
    window.addEventListener("pagehide", cancel, { once: true });
    if (signal?.aborted) return cancel();
    channel.port1.onmessage = ({ data }) => {
      if (performance.now() >= deadline)
        return finish(new EvaluationError("evaluation_timeout", "Ability evaluation exceeded 2,000 ms."));
      if (!data || typeof data !== "object") return cancel();
      if (data.error) finish(new EvaluationError(data.code, data.error));
      else {
        try {
          const rules = abilityFromRules(data.rules, scenario).rules;
          if (performance.now() >= deadline)
            finish(new EvaluationError("evaluation_timeout", "Ability evaluation exceeded 2,000 ms."));
          else finish(undefined, rules);
        }
        catch (error) {
          finish(EvaluationError.from(error));
        }
      }
    };
    channel.port1.onmessageerror = cancel;
    try {
      worker = new Worker(`${apiBase.replace(/\/+$/, "")}${executionPath}`);
      worker.onerror = (event) => {
        event.preventDefault();
        finish(new EvaluationError("worker_unavailable", event.message || "Ability worker could not start."));
      };
      worker.postMessage({ source, scenario, user: structuredClone(user) }, [channel.port2]);
    }
    catch (error) {
      finish(new EvaluationError("worker_unavailable", String(error)));
    }
  });
}

let brokerInstalled = false;
export function installAbilityBroker() {
  if (brokerInstalled) return;
  brokerInstalled = true;
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.source !== navigator.serviceWorker.controller
      || event.data?.type !== executionMessage) return;
    const { id, source, scenario, user, apiBase } = event.data;
    const port = event.ports[0];
    if (!port) return;
    const controller = new AbortController();
    port.onmessage = () => controller.abort();
    port.start();
    void executeAbility(source, scenario, user, apiBase, controller.signal).then(
      rules => port.postMessage({ id, rules }),
      error => port.postMessage({ id, error: error.message, code: error.code }),
    ).finally(() => {
      port.onmessage = null;
      port.close();
    });
  });
}
