import { normalizeApiBase, protocolVersion } from "../../app/protocol.ts";

export interface RuntimeConfig {
  apiBase: string;
  workerUrl?: string;
  workerScope?: string;
  session?: string;
}

async function probe(base: string, session?: string) {
  const response = await fetch(`${base}/health`, {
    cache: "no-store",
    headers: session === undefined ? undefined : { "x-playground-session": session },
  });
  if (response.ok && response.headers.get("x-casl-playground") === "1") {
    const body = await response.json();
    if (body.service === "casl-playground") return body.protocol === protocolVersion;
  }
  throw new Error(
    "The active Service Worker did not answer the playground health check. Check the API namespace and worker integration.",
  );
}

function waitForController(
  container: ServiceWorkerContainer,
  expected?: string,
  previous?: ServiceWorker | null,
  registration?: ServiceWorkerRegistration,
) {
  return new Promise<void>((resolve, reject) => {
    const active = () =>
      container.controller
      && container.controller !== previous
      && (!expected || container.controller.scriptURL === expected);
    if (active()) {
      resolve();
      return;
    }
    const finish = (error?: Error) => {
      clearTimeout(timer);
      container.removeEventListener("controllerchange", onChange);
      if (error) reject(error);
      else resolve();
    };
    const onChange = () => {
      if (active()) finish();
    };
    const timer = setTimeout(
      () =>
        finish(
          new Error(
            registration?.waiting && registration.active
              ? "A Service Worker update is waiting to activate. Save your changes in other playground tabs, close them, and retry. If the update is still waiting, close this tab and reopen the playground."
              : "Waiting for Service Worker control timed out. Check its scope and reload the page.",
          ),
        ),
      8000,
    );
    container.addEventListener("controllerchange", onChange);
  });
}

let registrationQueue: Promise<unknown> = Promise.resolve();

export async function connectRuntime(config: RuntimeConfig) {
  const apiBase = normalizeApiBase(config.apiBase);
  const container = navigator.serviceWorker;
  if (!container)
    throw new Error("Service Workers require HTTPS or localhost and a browser that supports them.");
  if (!config.workerUrl) {
    await waitForController(container);
    if (!(await probe(apiBase, config.session)))
      throw new Error("Update the host-managed playground worker to enable this version.");
    return;
  }

  const workerUrl = new URL(config.workerUrl, document.baseURI);
  workerUrl.searchParams.set("api", apiBase);
  const scope = new URL(
    config.workerScope ?? "./",
    config.workerScope ? document.baseURI : workerUrl,
  );
  const page = new URL(location.href);
  if (workerUrl.origin !== page.origin || scope.origin !== page.origin) {
    throw new Error(
      "Host the worker on this origin or embed the standalone playground in an iframe.",
    );
  }
  if (!page.href.startsWith(scope.href))
    throw new Error("The configured Service Worker scope must cover this page.");

  const register = async () => {
    const covering = await container.getRegistration();
    const existing = (await container.getRegistrations()).find(item => item.scope === scope.href);
    const scripts = [existing, covering]
      .flatMap(item => [item?.active, item?.waiting, item?.installing])
      .map(worker => worker?.scriptURL)
      .filter(Boolean);
    if (container.controller) scripts.push(container.controller.scriptURL);
    if (scripts.some(script => script !== workerUrl.href)) {
      throw new Error(
        "This page already has a Service Worker. Use the host-managed integration or an iframe.",
      );
    }
    return container.register(workerUrl, {
      scope: scope.href,
      type: "module",
      updateViaCache: "none",
    });
  };
  const guarded = () =>
    navigator.locks
      ? navigator.locks.request("casl-playground:registration", register)
      : register();
  const next = registrationQueue.then(guarded, guarded);
  registrationQueue = next;
  const previousController = container.controller;
  const registration = await next;
  if (registration.active && !registration.installing && !registration.waiting)
    await registration.update().catch(error => console.error("Unable to update registration:", error));
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  await waitForController(
    container,
    workerUrl.href,
    worker && worker !== previousController ? previousController : undefined,
    registration,
  );
  const previous = container.controller;
  if (await probe(apiBase, config.session)) return;
  await registration.update();
  await waitForController(container, workerUrl.href, previous, registration);
  if (!(await probe(apiBase, config.session)))
    throw new Error("The active playground worker is from an incompatible build.");
}
