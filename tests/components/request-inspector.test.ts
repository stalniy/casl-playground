import { defaultSeeds } from "../../src/api/infra/seeds/defaultSeeds.ts";
import { ContextProvider } from "@lit/context";
import { Client } from "../../src/ui/services/client.ts";
import { clientContext } from "../../src/ui/shared/client-context.ts";
import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import {
  RequestInspectorElement,
  type InspectorRequestEvent,
  type InspectorRefreshEvent,
} from "../../src/ui/request-inspector/request-inspector.ts";
import { scenarios } from "../../src/app/scenarios.ts";
import { defaultApiBase, traceMessage, type HttpTrace } from "../../src/app/protocol.ts";

function capture(
  element: RequestInspectorElement,
  id: string,
  session = "test",
  overrides: Partial<HttpTrace> = {},
) {
  const trace = {
    id,
    session,
    scenario: element.selection!.scenario,
    identity: element.selection!.identity,
    method: "GET",
    url: `${location.origin}${element.apiBase}/projects`,
    duration: 1,
    status: 200,
    request: { headers: {}, body: null },
    response: { headers: {}, body: null },
    steps: [],
    authorization: [],
    sql: [],
    ...overrides,
  } satisfies HttpTrace;
  navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
    data: { type: traceMessage, trace },
  }));
}

describe(RequestInspectorElement.name, () => {
  it("captures scoped worker traces and exposes selection and clearing methods", async () => {
    using state = await setup();
    const captured = vi.fn();
    state.element.addEventListener("inspector-capture", captured);
    capture(state.element, "foreign", "other-session");
    capture(state.element, "first");
    capture(state.element, "second");
    await state.element.updateComplete;
    expect(captured).toHaveBeenCalledTimes(2);
    expect(state.element.shadowRoot!.querySelectorAll(".request-row")).toHaveLength(2);
    state.element.select("first");
    await state.element.updateComplete;
    const rows = state.element.shadowRoot!.querySelectorAll(".request-row");
    expect(rows[1].getAttribute("aria-pressed")).toBe("true");
    expect(rows[0].getAttribute("aria-pressed")).toBe("false");
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({}, { headers: { "x-casl-playground": "1" } }),
    );
    let pending = "";
    const unsubscribe = state.client.onStart((id) => {
      pending = id;
    });
    try {
      await state.client.fetch(state.element.selection!, {
        method: "GET",
        path: "/projects",
      });
    }
    finally {
      unsubscribe();
      fetch.mockRestore();
    }
    state.element.clear();
    capture(state.element, "first");
    capture(state.element, pending);
    await state.element.updateComplete;
    expect(state.element.shadowRoot!.querySelectorAll(".request-row")).toHaveLength(0);
  });

  it("preserves the detail tab on capture and resets it on explicit selection", async () => {
    using state = await setup();
    capture(state.element, "first");
    await state.screen.getByRole("button", { name: "Headers & body" }).click();
    const headers = state.screen.getByRole("button", { name: "Headers & body" });
    await expect.element(headers).toHaveAttribute("aria-pressed", "true");
    capture(state.element, "second");
    await expect.element(headers).toHaveAttribute("aria-pressed", "true");
    state.element.select("first");
    await expect.element(state.screen.getByRole("button", { name: "Trace", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("separates row filters and field permissions in the execution trace", async () => {
    using state = await setup();
    const base = {
      stage: "sql-filter" as const,
      scenario: "rebac" as const,
      subject: "Workspace",
      action: "read",
      predicate: "0 = 1",
      params: [],
      relevantRules: [],
    };
    capture(state.element, "predicates", "test", { steps: [
      { kind: "predicate", filter: { ...base, use: { clause: "WHERE" } } },
      { kind: "predicate", filter: {
        ...base,
        use: { clause: "WHERE", row: "proposed" },
        action: "update",
        fields: ["name"],
      } },
      { kind: "predicate", filter: {
        ...base,
        use: { clause: "SELECT", permission: "fields" },
        fields: ["name", "description"],
      } },
    ] });

    await expect.element(state.screen.getByRole("heading", { name: "Record predicate · read Workspace" }))
      .toBeVisible();
    await expect.element(state.screen.getByText("Requires permission for name on the proposed row."))
      .toBeVisible();
    const projectedFields = state.screen.getByText("Sets $permissions.read.fields for name, description.");
    await expect.element(projectedFields).not.toBeVisible();
    await state.screen.getByText("Response permissions · 1 SQL predicate", { exact: true }).click();
    await expect.element(projectedFields).toBeVisible();
  });

  it("releases its client subscription on disconnect and restores it on reconnect", async () => {
    using state = await setup();
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({}, { headers: { "x-casl-playground": "1" } }),
    );
    try {
      state.element.remove();
      await state.client.fetch(state.element.selection!, {
        method: "GET",
        path: "/projects",
      });
      const disconnectedId = new Headers(fetch.mock.calls[0][1]!.headers).get("x-request-id")!;
      state.screen.container.appendChild(state.element);
      await state.element.updateComplete;
      await state.client.fetch(state.element.selection!, {
        method: "GET",
        path: "/projects",
      });
      const reconnectedId = new Headers(fetch.mock.calls[1][1]!.headers).get("x-request-id")!;
      state.element.clear();
      const captured = vi.fn();
      state.element.addEventListener("inspector-capture", captured);
      capture(state.element, disconnectedId);
      capture(state.element, reconnectedId);
      await state.element.updateComplete;
      expect(state.element.shadowRoot!.querySelectorAll(".request-row")).toHaveLength(1);
      expect(captured).toHaveBeenCalledOnce();
      expect((captured.mock.calls[0][0] as CustomEvent<HttpTrace>).detail.id).toBe(disconnectedId);
    }
    finally {
      fetch.mockRestore();
    }
  });

  it("owns composer validation and requests sending and refreshing through DOM events", async () => {
    using state = await setup();
    const request = vi.fn((event: Event) => {
      const send = event as InspectorRequestEvent;
      expect(send.detail.operation).toBe("compose");
      expect(send.detail.selection).toEqual(state.element.selection);
      send.response = Promise.resolve(Response.json({}, { headers: { "x-request-id": "sent" } }));
    });
    const refresh = vi.fn((event: Event) => {
      (event as InspectorRefreshEvent).completion = Promise.resolve();
    });
    state.element.addEventListener("inspector-request", request);
    state.element.addEventListener("inspector-refresh", refresh);
    await state.screen.getByRole("button", { name: "Compose request" }).click();
    await state.screen.getByRole("textbox", { name: "Request headers (JSON object)" }).fill("[]");
    await state.screen.getByRole("button", { name: "Send request" }).click();
    await expect.element(state.screen.getByRole("alert")).toHaveTextContent(
      "Headers must be a JSON object with string values.",
    );
    expect(request).not.toHaveBeenCalled();
    await state.screen.getByRole("textbox", { name: "Request headers (JSON object)" }).fill("{}");
    await state.screen.getByRole("button", { name: "Send request" }).click();
    await expect.poll(() => refresh.mock.calls.length).toBe(1);
    expect(request).toHaveBeenCalledOnce();
    expect(state.element.shadowRoot!.querySelector("dialog")!.open).toBe(false);
    await expect.element(state.screen.getByRole("status")).toHaveTextContent(
      "PATCH /projects/atlas · HTTP 200",
    );
  });

  it("replays a captured draft with users from its original scenario", async () => {
    using state = await setup();
    capture(state.element, "captured", "test", {
      scenario: "rbac",
      identity: "maya",
      method: "PATCH",
      url: `${location.origin}${state.element.apiBase}/projects/atlas?include=memberships`,
      request: {
        headers: { "accept": "application/json", "x-playground-session": "test" },
        body: "{\"name\":\"Updated\"}",
      },
    });
    let resolveUsers!: (response: Response) => void;
    const users = new Promise<Response>((resolve) => {
      resolveUsers = resolve;
    });
    const request = vi.fn<(event: Event) => void>()
      .mockImplementationOnce((event) => {
        (event as InspectorRequestEvent).response = users;
      })
      .mockImplementationOnce((event) => {
        (event as InspectorRequestEvent).response = Promise.resolve(
          Response.json({}, { headers: { "x-request-id": "replayed" } }),
        );
      });
    const refresh = vi.fn();
    state.element.addEventListener("inspector-request", request);
    state.element.addEventListener("inspector-refresh", refresh);

    await state.screen.getByRole("button", { name: "Replay" }).click();
    const send = state.screen.getByRole("button", { name: "Send request" });
    await expect.element(send).toBeDisabled();
    expect((request.mock.calls[0][0] as InspectorRequestEvent).detail).toEqual({
      draft: { method: "GET", path: "/users" },
      operation: "list-users",
      selection: { session: "test", scenario: "rbac", identity: "maya" },
    });
    await expect.element(state.screen.getByRole("combobox", { name: "Method" })).toHaveValue("PATCH");
    const path = state.screen.getByRole("textbox", { name: /Path within/ });
    await expect.element(path).toHaveValue("/projects/atlas?include=memberships");
    await expect.element(state.screen.getByRole("textbox", { name: "JSON body" }))
      .toHaveValue("{\"name\":\"Updated\"}");
    await path.fill("/projects/beacon");
    resolveUsers(Response.json({ users: defaultSeeds.users, tenants: [] }));
    await expect.element(send).toBeEnabled();
    const identity = state.screen.getByRole("combobox", { name: "Send as" });
    await expect.element(identity).toHaveValue("maya");
    await identity.selectOptions("noah");
    await send.click();

    await expect.element(state.screen.getByRole("status")).toHaveTextContent(
      "PATCH /projects/beacon · HTTP 200",
    );
    expect(request).toHaveBeenCalledTimes(2);
    expect((request.mock.calls[1][0] as InspectorRequestEvent).detail).toEqual({
      draft: {
        method: "PATCH",
        path: "/projects/beacon",
        body: "{\"name\":\"Updated\"}",
        headers: { accept: "application/json" },
      },
      operation: "replay",
      selection: { session: "test", scenario: "rbac", identity: "noah" },
    });
    expect(refresh).not.toHaveBeenCalled();
    capture(state.element, "replayed", "test", { scenario: "rbac", identity: "noah" });
    capture(state.element, "newer");
    await state.element.updateComplete;
    const rows = state.element.shadowRoot!.querySelectorAll(".request-row");
    expect(rows[0].getAttribute("aria-pressed")).toBe("false");
    expect(rows[1].getAttribute("aria-pressed")).toBe("true");
  });

  it("ignores a replay user load after switching context and opening the composer", async () => {
    using state = await setup();
    capture(state.element, "captured", "test", { scenario: "rbac" });
    let resolveUsers!: (response: Response) => void;
    const users = new Promise<Response>((resolve) => {
      resolveUsers = resolve;
    });
    state.element.addEventListener("inspector-request", (event) => {
      (event as InspectorRequestEvent).response = users;
    });

    await state.screen.getByRole("button", { name: "Replay" }).click();
    await expect.element(state.screen.getByRole("button", { name: "Send request" })).toBeDisabled();
    state.element.selection = { ...state.element.selection!, identity: "noah" };
    await state.element.updateComplete;
    await state.screen.getByRole("button", { name: "Compose request" }).click();
    const response = Response.json({ users: [], tenants: [] });
    const read = vi.spyOn(response, "json");
    resolveUsers(response);
    await expect.poll(() => read.mock.calls.length).toBe(1);
    await read.mock.results[0].value;
    await state.element.updateComplete;
    await expect.element(state.screen.getByRole("combobox", { name: "Send as" })).toHaveValue("noah");
    await expect.element(state.screen.getByRole("button", { name: "Send request" })).toBeEnabled();
    await expect.element(state.screen.getByRole("combobox", { name: "Method" })).toHaveValue("PATCH");
  });

  it("ignores a pending send after switching context", async () => {
    using state = await setup();
    let resolve!: (response: Response) => void;
    const response = new Promise<Response>((done) => {
      resolve = done;
    });
    state.element.addEventListener("inspector-request", (event) => {
      (event as InspectorRequestEvent).response = response;
    });
    const refresh = vi.fn();
    state.element.addEventListener("inspector-refresh", refresh);
    await state.screen.getByRole("button", { name: "Compose request" }).click();
    await state.screen.getByRole("button", { name: "Send request" }).click();
    state.element.selection = { ...state.element.selection!, identity: "other" };
    await state.element.updateComplete;
    resolve(Response.json({}));
    await response;
    await state.element.updateComplete;
    expect(refresh).not.toHaveBeenCalled();
    expect(state.element.shadowRoot!.querySelector("[role=\"status\"]")).toBeNull();
  });

  it("closes the composer on context changes and releases its trace listener on disconnect", async () => {
    using state = await setup();
    await state.screen.getByRole("button", { name: "Compose request" }).click();
    state.element.selection = { ...state.element.selection!, session: "next" };
    await state.element.updateComplete;
    expect(state.element.shadowRoot!.querySelector("dialog")!.open).toBe(false);
    state.element.apiBase = `${defaultApiBase}/other`;
    await state.element.updateComplete;
    const captured = vi.fn();
    state.element.addEventListener("inspector-capture", captured);
    state.element.remove();
    capture(state.element, "late", "next");
    expect(captured).not.toHaveBeenCalled();
  });
});

async function setup() {
  const scenario = scenarios[3];
  const host = document.body.appendChild(document.createElement("div"));
  const client = new Client(defaultApiBase);
  new ContextProvider(host, { context: clientContext, initialValue: client });
  const screen = render(html`
    <casl-request-inspector
      .selection=${{ session: "test", scenario: scenario.id, identity: defaultSeeds.users[0].id }}
      .users=${defaultSeeds.users}
      .ready=${true}
    ></casl-request-inspector>
  `, { container: host });
  const element = screen.container.querySelector("casl-request-inspector")!;
  await element.updateComplete;
  return {
    screen,
    client,
    element,
    [Symbol.dispose]() {
      screen.unmount();
    },
  };
}
