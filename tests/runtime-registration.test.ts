import { describe, expect, it, vi } from "vitest";
import { connectRuntime } from "../src/ui/serviceWorker/register.ts";
import { protocolVersion } from "../src/app/protocol.ts";

describe(connectRuntime.name, () => {
  it("updates an existing compatible worker before loading the API", async () => {
    using cleanup = setup();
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
    cleanup.stub(container, fetch);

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
    using cleanup = setup();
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
    cleanup.stub(container, vi.fn(async () => {
      expect(container.controller).toBe(replacement);
      return Response.json({ service: "casl-playground", protocol: protocolVersion }, {
        headers: { "x-casl-playground": "1" },
      });
    }));

    await connectRuntime({ apiBase: "/api", workerUrl: "/worker.js", workerScope: "/" });
    expect(registration.update).toHaveBeenCalledOnce();
  });

  it("keeps using the current worker when the update check finds no changes", async () => {
    using cleanup = setup();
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
    cleanup.stub(container, vi.fn(async () => Response.json({
      service: "casl-playground",
      protocol: protocolVersion,
    }, { headers: { "x-casl-playground": "1" } })));

    await connectRuntime({ apiBase: "/api", workerUrl: "/worker.js", workerScope: "/" });
    expect(registration.update).toHaveBeenCalledOnce();
    expect(container.controller).toBe(worker);
  });

  it("reports an activation timeout when the update is waiting", async () => {
    using cleanup = setup();
    vi.useFakeTimers();
    const url = "http://localhost/worker.js?api=%2Fapi";
    const previous = { scriptURL: url, state: "activated" };
    const replacement = { scriptURL: url, state: "installing" };
    const registration = {
      scope: "http://localhost/",
      active: previous,
      installing: replacement as typeof replacement | undefined,
      waiting: undefined as typeof replacement | undefined,
    };
    const container = Object.assign(new EventTarget(), {
      controller: previous,
      getRegistration: vi.fn(async () => registration),
      getRegistrations: vi.fn(async () => [registration]),
      register: vi.fn(async () => registration),
    });
    const fetch = vi.fn();
    cleanup.stub(container, fetch);

    const result = expect(connectRuntime({ apiBase: "/api", workerUrl: "/worker.js", workerScope: "/" }))
      .rejects.toThrow("A Service Worker update is waiting to activate");
    await vi.advanceTimersByTimeAsync(1000);
    replacement.state = "installed";
    registration.installing = undefined;
    registration.waiting = replacement;
    await vi.advanceTimersByTimeAsync(8000);
    await result;
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports a control timeout when the update is still installing", async () => {
    using cleanup = setup();
    vi.useFakeTimers();
    const url = "http://localhost/worker.js?api=%2Fapi";
    const previous = { scriptURL: url, state: "activated" };
    const replacement = { scriptURL: url, state: "installing" };
    const registration = {
      scope: "http://localhost/",
      active: previous,
      installing: replacement as typeof replacement | undefined,
      waiting: undefined as typeof replacement | undefined,
    };
    const container = Object.assign(new EventTarget(), {
      controller: previous,
      getRegistration: vi.fn(async () => registration),
      getRegistrations: vi.fn(async () => [registration]),
      register: vi.fn(async () => registration),
    });
    const fetch = vi.fn();
    cleanup.stub(container, fetch);

    const result = expect(connectRuntime({ apiBase: "/api", workerUrl: "/worker.js", workerScope: "/" }))
      .rejects.toThrow("Waiting for Service Worker control timed out");
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(8000);
    await result;
    expect(fetch).not.toHaveBeenCalled();
  });
});

function setup() {
  return {
    stub(serviceWorker: unknown, fetch: unknown) {
      vi.stubGlobal("navigator", { serviceWorker });
      vi.stubGlobal("document", { baseURI: "http://localhost/" });
      vi.stubGlobal("location", new URL("http://localhost/"));
      vi.stubGlobal("fetch", fetch);
    },
    [Symbol.dispose]() {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
  };
}
