import { createPlaygroundFetchHandler } from "./worker-integration";

declare const self: ServiceWorkerGlobalScope;

const config = new URL(self.location.href).searchParams;
const onFetch = createPlaygroundFetchHandler(self, {
  apiBase: config.get("api") ?? undefined,
  wasmUrl: config.get("wasm") ?? undefined,
});
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", onFetch);
