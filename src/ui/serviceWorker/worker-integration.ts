import "./lockdown.ts";
import { Hono } from "hono";
import { handle } from "@hono/service-worker";
import { type ExecutionTrace, SessionService, createApi, identifier } from "../../api/index.ts";
import { defaultApiBase, normalizeApiBase, traceMessage, type HttpTrace } from "../../app/protocol.ts";

async function observedResponse(
  request: Request,
  response: Response,
  actual: ExecutionTrace,
  started: number,
): Promise<HttpTrace> {
  const duration = performance.now() - started;
  const contentType = response.headers.get("content-type");
  const binary = contentType?.startsWith("application/sql");
  const [requestBody, responseBody] = await Promise.all([
    request.body ? request.text() : null,
    binary
      ? `PostgreSQL SQL dump (${response.headers.get("content-length")} bytes)`
      : response.body
        ? response.clone().text()
        : null,
  ]);
  return {
    ...actual,
    steps: [...actual.steps, { kind: "response", status: response.status }],
    id: response.headers.get("x-request-id") ?? request.headers.get("x-request-id") ?? "",
    session: request.headers.get("x-playground-session") ?? "",
    scenario: request.headers.get("x-playground-scenario") ?? "",
    identity: request.headers.get("x-playground-identity") ?? "",
    url: request.url,
    method: request.method,
    status: response.status,
    duration,
    request: { body: requestBody, headers: Object.fromEntries(request.headers) },
    response: { body: responseBody, headers: Object.fromEntries(response.headers) },
  };
}

export interface WorkerOptions {
  apiBase?: string;
}

const sessionsByWorker = new WeakMap<ServiceWorkerGlobalScope, SessionService>();

export function createPlaygroundFetchHandler(
  worker: ServiceWorkerGlobalScope,
  options: WorkerOptions = {},
) {
  const origin = worker.location.origin;
  const base = normalizeApiBase(options.apiBase ?? defaultApiBase);
  let sessions = sessionsByWorker.get(worker);
  if (!sessions) {
    sessions = new SessionService();
    sessionsByWorker.set(worker, sessions);
  }
  const api = createApi(base, sessions);
  const transport = new Hono();
  transport.all("*", async (c) => {
    const started = performance.now();
    const event = c.executionCtx as unknown as FetchEvent;
    const request = c.req.raw;
    const actual: ExecutionTrace = { steps: [], authorization: [], sql: [] };
    const original = event.clientId ? request.clone() : undefined;
    const response = await api.fetch(request, { trace: actual });
    response.headers.set("x-casl-playground", "1");
    response.headers.set("cache-control", "no-store");
    response.headers.set(
      "x-request-id",
      request.headers.get("x-request-id") ?? crypto.randomUUID(),
    );
    if (original && new URL(request.url).pathname !== `${base}/health`) {
      const observed = observedResponse(original, response, actual, started);

      event.waitUntil(
        Promise.all([worker.clients.get(event.clientId), observed])
          .then(([client, trace]) => {
            client?.postMessage({ type: traceMessage, trace });
          })
          .catch(error => console.error("CASL Playground trace", error)),
      );
    }
    return response;
  });

  const dispatch = handle(transport, {});
  return (event: FetchEvent) => {
    const url = new URL(event.request.url);
    if (url.origin !== origin || (url.pathname !== base && !url.pathname.startsWith(`${base}/`)))
      return false;
    if (url.pathname === `${base}/health` && event.request.method === "GET") {
      const session = identifier.safeParse(event.request.headers.get("x-playground-session"));
      if (session.success) {
        event.waitUntil(sessions.warmup(session.data).catch(error =>
          console.error("CASL Playground database warmup", error)));
      }
    }
    dispatch(event);
    return true;
  };
}
