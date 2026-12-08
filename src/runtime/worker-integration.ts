import { Hono } from 'hono';
import { UseCases } from '../api/use-cases/store';
import { handle } from '@hono/service-worker';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import wasmAsset from 'sql.js/dist/sql-wasm.wasm?url';
import { createApi } from '../api/routes';
import { DatabaseSessions } from '../api/db/session-store';
import { indexedDbSnapshots } from '../api/db/snapshots';
import type { ExecutionTrace } from '../api/trace';
import { defaultApiBase, normalizeApiBase, traceMessage, type HttpTrace } from './protocol';

async function observedResponse(request: Request, response: Response, actual: ExecutionTrace, started: number): Promise<HttpTrace> {
  const duration = performance.now() - started;
  const contentType = response.headers.get('content-type');
  const binary = contentType === 'application/vnd.sqlite3';
  const [requestBody, responseBody] = await Promise.all([
    request.body ? request.text() : null,
    binary ? response.arrayBuffer().then(data => `SQLite database (${data.byteLength} bytes)`) : response.body ? response.text() : null,
  ]);
  return {
    ...actual,
    steps: [...actual.steps, { kind: 'response', status: response.status }],
    id: response.headers.get('x-request-id') ?? request.headers.get('x-request-id') ?? '',
    session: request.headers.get('x-playground-session') ?? '',
    scenario: request.headers.get('x-playground-scenario') ?? '',
    identity: request.headers.get('x-playground-identity') ?? '',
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
  wasmUrl?: string | URL;
}

export function createPlaygroundFetchHandler(worker: ServiceWorkerGlobalScope, options: WorkerOptions = {}) {
  const origin = worker.location.origin;
  const base = normalizeApiBase(options.apiBase ?? defaultApiBase);
  let initialization: Promise<SqlJsStatic> | undefined;
  const sqlite = () => {
    initialization ??= (async () => {
      try {
        const download = await fetch(options.wasmUrl ?? wasmAsset);
        if (!download.ok) throw new Error(`HTTP ${download.status}`);
        return await initSqlJs({ wasmBinary: await download.arrayBuffer() });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`SQLite WASM could not initialize. ${reason}`, { cause: error });
      }
    })().catch(error => { initialization = undefined; throw error; });
    return initialization;
  };
  const snapshots = indexedDbSnapshots();
  const lock = worker.navigator.locks
    ? <T>(key: string, work: () => Promise<T>) => worker.navigator.locks.request(key, work) as Promise<T>
    : undefined;
  const sessions = new DatabaseSessions(sqlite, snapshots, lock);
  const api = createApi(base, sessions, new UseCases(sqlite, snapshots, lock));
  const transport = new Hono();
  transport.all('*', async c => {
    const started = performance.now();
    const event = c.executionCtx as unknown as FetchEvent;
    const request = c.req.raw;
    const actual: ExecutionTrace = { steps: [], authorization: [], sql: [] };
    const path = new URL(request.url).pathname.slice(base.length);
    const generated = path === '/use-cases' || path.startsWith('/use-cases/');
    const original = event.clientId && (!generated || /^\/use-cases\/[^/]+\/records(?:\/|$)/.test(path))
      ? request.clone() : undefined;
    const response = await api.fetch(request, { trace: actual });
    response.headers.set('x-casl-playground', '1');
    response.headers.set('cache-control', 'no-store');
    response.headers.set('x-request-id', request.headers.get('x-request-id') ?? crypto.randomUUID());
    if (original && new URL(request.url).pathname !== `${base}/health`) {
      const observed = observedResponse(original, response.clone(), actual, started);
      // The response promise keeps the event alive until this registration.
      event.waitUntil(Promise.all([worker.clients.get(event.clientId), observed]).then(([client, trace]) => {
        client?.postMessage({ type: traceMessage, trace });
      }).catch(error => console.error('CASL Playground trace', error)));
    }
    return response;
  });

  const dispatch = handle(transport, {});
  return (event: FetchEvent) => {
    const url = new URL(event.request.url);
    if (url.origin !== origin || (url.pathname !== base && !url.pathname.startsWith(`${base}/`))) return false;
    dispatch(event);
    return true;
  };
}
