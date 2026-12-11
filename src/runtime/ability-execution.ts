import type { Identity, ScenarioId } from "../app/domain";
import { evaluationDeadline, EvaluationError } from "../auth/evaluation";
import { transpileAbility } from "./ability-transpilation";
import { abilityFromRules } from "../auth/validated-rules";

export const executionMessage = "casl-playground:evaluate";
export const executionPath = "/runtime/ability-worker.js";

const idleWorkers = new Map<string, { source: string; worker: Worker }>();
let cleanupInstalled = false;

function installWorkerCleanup() {
  if (cleanupInstalled) return;
  cleanupInstalled = true;
  window.addEventListener("pagehide", () => {
    for (const { worker } of idleWorkers.values()) worker.terminate();
    idleWorkers.clear();
  });
}

export function executeAbility(
  source: string,
  scenario: ScenarioId,
  user: Identity,
  apiBase: string,
  signal?: AbortSignal,
  cacheKey = "preview",
) {
  return new Promise<unknown[]>((resolve, reject) => {
    installWorkerCleanup();
    const key = `${apiBase}/${scenario}/${cacheKey}`;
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
        if (error) worker.terminate();
        else {
          idleWorkers.get(key)?.worker.terminate();
          idleWorkers.set(key, { source, worker });
          if (idleWorkers.size > 8) {
            const oldest = idleWorkers.keys().next().value!;
            idleWorkers.get(oldest)!.worker.terminate();
            idleWorkers.delete(oldest);
          }
        }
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
    void transpileAbility(source).then((javascript) => {
      if (done) return;
      try {
      const idle = idleWorkers.get(key);
      idleWorkers.delete(key);
      if (idle?.source === source) worker = idle.worker;
      else {
        idle?.worker.terminate();
        worker = new Worker(`${apiBase.replace(/\/+$/, "")}${executionPath}`);
      }
      worker.onerror = (event) => {
        event.preventDefault();
        finish(new EvaluationError("worker_unavailable", event.message || "Ability worker could not start."));
      };
      worker.postMessage({ javascript, scenario, user: structuredClone(user) }, [channel.port2]);
    }
    catch (error) {
      finish(new EvaluationError("worker_unavailable", String(error)));
      }
    }, error => finish(EvaluationError.from(error)));
  });
}

let brokerInstalled = false;
export function installAbilityBroker() {
  if (brokerInstalled) return;
  brokerInstalled = true;
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.source !== navigator.serviceWorker.controller
      || event.data?.type !== executionMessage) return;
    const { id, source, scenario, user, apiBase, cacheKey } = event.data;
    const port = event.ports[0];
    if (!port) return;
    const controller = new AbortController();
    port.onmessage = () => controller.abort();
    port.start();
    void executeAbility(source, scenario, user, apiBase, controller.signal, cacheKey).then(
      rules => port.postMessage({ id, rules }),
      error => port.postMessage({ id, error: error.message, code: error.code }),
    ).finally(() => {
      port.onmessage = null;
      port.close();
    });
  });
}
