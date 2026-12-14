import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import {
  RequestInspectorElement,
  type InspectorRequestEvent,
  type InspectorRefreshEvent,
} from "../../src/components/request-inspector/request-inspector";
import { scenarios } from "../../src/scenarios";
import { defaultApiBase, traceMessage, type HttpTrace } from "../../src/runtime/protocol";

async function setup() {
  const scenario = scenarios[3];
  const screen = render(html`<casl-request-inspector
      .selection=${{ session: "test", scenario: scenario.id, identity: scenario.seed.identities[0].id }}
      .users=${scenario.seed.identities}
      .ready=${true}
    ></casl-request-inspector>`);
  const element = screen.container.querySelector("casl-request-inspector")!;
  await element.updateComplete;
  return {
    screen,
    element,
    [Symbol.dispose]() { screen.unmount(); },
  };
}

function capture(element: RequestInspectorElement, id: string, session = "test") {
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
    state.element.track("pending");
    state.element.clear();
    capture(state.element, "first");
    capture(state.element, "pending");
    await state.element.updateComplete;
    expect(state.element.shadowRoot!.querySelectorAll(".request-row")).toHaveLength(0);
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
