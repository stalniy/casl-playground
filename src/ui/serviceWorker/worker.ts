import { createPlaygroundFetchHandler } from "./worker-integration.ts";

declare const self: ServiceWorkerGlobalScope;

const config = new URL(self.location.href).searchParams;
const onFetch = createPlaygroundFetchHandler(self, {
  apiBase: config.get("api") ?? undefined,
});
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", onFetch);
