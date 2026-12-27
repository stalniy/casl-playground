import type { ScenarioId } from "../../app/domain";
import { normalizeApiBase, type HttpTrace } from "../../app/protocol";

export interface RequestDraft {
  method: string;
  path: string;
  body?: string;
  headers?: Record<string, string>;
}

export interface Selection {
  session: string;
  scenario: ScenarioId;
  identity: string;
}

export function endpoint(basePath: string, path: string) {
  const base = normalizeApiBase(basePath);
  const url = new URL(path.replace(/^\/+/, ""), `${location.origin}${base}/`);
  if (url.origin !== location.origin || !url.pathname.startsWith(`${base}/`)) {
    throw new Error("The request must stay inside the playground API namespace.");
  }
  return url;
}

export class Client {
  readonly #events = new EventTarget();
  readonly #apiBasePath: string;

  constructor(basePath: string) {
    this.#apiBasePath = basePath;
  }

  onStart(callback: (id: string) => void) {
    const listener = (event: Event) => callback((event as CustomEvent<string>).detail);
    this.#events.addEventListener("start", listener);
    return () => this.#events.removeEventListener("start", listener);
  }

  async fetch(
    selection: Selection,
    request: RequestDraft,
    signal?: AbortSignal,
  ) {
    const url = endpoint(this.#apiBasePath, request.path);
    const headers = new Headers(request.headers);
    headers.set("x-playground-session", selection.session);
    headers.set("x-playground-scenario", selection.scenario);
    headers.set("x-playground-identity", selection.identity);
    const id = crypto.randomUUID();
    headers.set("x-request-id", id);
    this.#events.dispatchEvent(new CustomEvent("start", { detail: id }));
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body;
    if (body !== undefined && !headers.has("content-type"))
      headers.set("content-type", "application/json");
    const response = await fetch(url, {
      method: request.method,
      headers,
      body,
      signal,
      cache: "no-store",
    });
    if (response.headers.get("x-casl-playground") !== "1")
      throw new Error("The request did not reach the playground Service Worker.");
    return response;
  }
}

export async function readResponse<T>(response: Response) {
  if (!response.ok) {
    const { error } = await response.json();
    throw new Error(`${response.status} · ${error}`);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export function replayDraft(basePath: string, trace: HttpTrace): RequestDraft {
  const url = new URL(trace.url);
  const base = normalizeApiBase(basePath);
  if (!url.pathname.startsWith(`${base}/`))
    throw new Error("This request used a different API namespace.");
  const browserHeaders = new Set([
    "accept-encoding",
    "accept-language",
    "connection",
    "content-length",
    "cookie",
    "host",
    "origin",
    "referer",
    "user-agent",
    "x-request-id",
  ]);
  const headers = Object.fromEntries(
    Object.entries(trace.request.headers).filter(
      ([key]) =>
        !browserHeaders.has(key)
        && !["sec-", "proxy-", "x-playground-"].some(prefix => key.startsWith(prefix)),
    ),
  );
  return {
    method: trace.method,
    path: url.pathname.slice(base.length) + url.search,
    body: trace.request.body ?? undefined,
    headers,
  };
}
