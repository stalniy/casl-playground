import { afterEach, expect, it, vi } from "vitest";
import { connectRuntime } from "../src/runtime/register";
import { protocolVersion } from "../src/runtime/protocol";

afterEach(() => vi.unstubAllGlobals());

it("updates an existing compatible worker before loading the API", async () => {
  const url = "http://localhost/worker.js?api=%2Fapi";
  const previous = { scriptURL: url };
  const replacement = { scriptURL: url };
  const registration = {
    scope: "http://localhost/",
    active: previous,
    installing: undefined as typeof replacement | undefined,
    waiting: undefined,
  };
  const container = Object.assign(new EventTarget(), {
    controller: previous,
    getRegistration: vi.fn(async () => registration),
    getRegistrations: vi.fn(async () => [registration]),
    register: vi.fn(async () => {
      registration.installing = replacement;
      setTimeout(() => {
        container.controller = replacement;
        registration.active = replacement;
        registration.installing = undefined;
        container.dispatchEvent(new Event("controllerchange"));
      }, 0);
      return registration;
    }),
  });
  const fetch = vi.fn(async () => {
    expect(container.controller).toBe(replacement);
    return Response.json({ service: "casl-playground", protocol: protocolVersion }, {
      headers: { "x-casl-playground": "1" },
    });
  });
  vi.stubGlobal("navigator", { serviceWorker: container });
  vi.stubGlobal("document", { baseURI: "http://localhost/" });
  vi.stubGlobal("location", new URL("http://localhost/"));
  vi.stubGlobal("fetch", fetch);

  await connectRuntime({
    apiBase: "/api",
    workerUrl: "/worker.js",
    workerScope: "/",
    session: "test-session",
  });
  expect(container.register).toHaveBeenCalledWith(new URL(url), {
    scope: "http://localhost/",
    type: "module",
    updateViaCache: "none",
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith("/api/health", {
    cache: "no-store",
    headers: { "x-playground-session": "test-session" },
  });
});

it("waits for the update check when registration initially exposes only the old worker", async () => {
  const url = "http://localhost/worker.js?api=%2Fapi";
  const previous = { scriptURL: url, state: "activated" };
  const replacement = { scriptURL: url, state: "installing" };
  const registration = Object.assign(new EventTarget(), {
    scope: "http://localhost/",
    active: previous,
    installing: undefined as typeof replacement | undefined,
    waiting: undefined,
    update: vi.fn(async () => {
      registration.installing = replacement;
      setTimeout(() => {
        container.controller = replacement;
        registration.active = replacement;
        registration.installing = undefined;
        container.dispatchEvent(new Event("controllerchange"));
      }, 0);
      return registration;
    }),
  });
  const container = Object.assign(new EventTarget(), {
    controller: previous,
    getRegistration: vi.fn(async () => registration),
    getRegistrations: vi.fn(async () => [registration]),
    register: vi.fn(async () => registration),
  });
  vi.stubGlobal("navigator", { serviceWorker: container });
  vi.stubGlobal("document", { baseURI: "http://localhost/" });
  vi.stubGlobal("location", new URL("http://localhost/"));
  vi.stubGlobal("fetch", vi.fn(async () => {
    expect(container.controller).toBe(replacement);
    return Response.json({ service: "casl-playground", protocol: protocolVersion }, {
      headers: { "x-casl-playground": "1" },
    });
  }));

  await connectRuntime({ apiBase: "/api", workerUrl: "/worker.js", workerScope: "/" });
  expect(registration.update).toHaveBeenCalledOnce();
});

it("keeps using the current worker when the update check finds no changes", async () => {
  const url = "http://localhost/worker.js?api=%2Fapi";
  const worker = { scriptURL: url };
  const registration = {
    scope: "http://localhost/",
    active: worker,
    installing: undefined,
    waiting: undefined,
    update: vi.fn(async () => registration),
  };
  const container = Object.assign(new EventTarget(), {
    controller: worker,
    getRegistration: vi.fn(async () => registration),
    getRegistrations: vi.fn(async () => [registration]),
    register: vi.fn(async () => registration),
  });
  vi.stubGlobal("navigator", { serviceWorker: container });
  vi.stubGlobal("document", { baseURI: "http://localhost/" });
  vi.stubGlobal("location", new URL("http://localhost/"));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    service: "casl-playground",
    protocol: protocolVersion,
  }, { headers: { "x-casl-playground": "1" } })));

  await connectRuntime({ apiBase: "/api", workerUrl: "/worker.js", workerScope: "/" });
  expect(registration.update).toHaveBeenCalledOnce();
  expect(container.controller).toBe(worker);
});
