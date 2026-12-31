import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import { Client } from "../../src/ui/services/client.ts";
import { CaslPlayground, type CaslObserveDetail } from "../../src/ui/playground/casl-playground.ts";
import { AuthorizationRequestEvent } from "../../src/ui/playground/authorization.ts";
import { InspectorRequestEvent } from "../../src/ui/request-inspector/request-inspector.ts";

vi.mock("../../src/runtime/register", () => ({
  connectRuntime: async () => {
    throw new Error("Runtime unavailable in this test");
  },
}));

describe(CaslPlayground.name + " analytics", () => {
  it("records initial and subsequent scenario usage without runtime or identity events", async () => {
    using state = await setup();
    expect(state.observations).toEqual([{ event: "scenario-used", scenario: "abac" }]);
    state.element.identity = "bob";
    await state.element.updateComplete;
    state.element.scenario = "rbac";
    await state.element.updateComplete;
    expect(state.observations).toEqual([
      { event: "scenario-used", scenario: "abac" },
      { event: "scenario-used", scenario: "rbac" },
    ]);
  });

  it.each(["compose", "replay"] as const)("records %s once when sent, using its own scenario", async (operation) => {
    using state = await setup();
    state.execute.mockResolvedValue(Response.json({}));
    const request = new InspectorRequestEvent(
      { method: "GET", path: "/users" },
      operation,
      { session: "test", scenario: "rbac", identity: "alice" },
    );
    state.inspector.dispatchEvent(request);
    await request.response;
    expect(state.observations.slice(1)).toEqual([
      { event: "request", operation, scenario: "rbac" },
    ]);
  });

  it("records a successful scenario save", async () => {
    using state = await setup();
    state.execute.mockResolvedValue(Response.json({}, { status: 200 }));
    const request = new AuthorizationRequestEvent(
      { method: "PUT", path: "/ability", body: "{}" },
      "save-ability",
    );
    state.authorization.dispatchEvent(request);
    await request.response?.catch(() => undefined);
    expect(state.observations.slice(1)).toEqual([
      { event: "scenario-modified", scenario: "abac", outcome: "success" },
    ]);
  });

  it.each([400, 500])("records a failed scenario save for HTTP %s", async (status) => {
    using state = await setup();
    state.execute.mockResolvedValue(Response.json({}, { status }));
    const request = new AuthorizationRequestEvent(
      { method: "PUT", path: "/ability", body: "{}" },
      "save-ability",
    );
    state.authorization.dispatchEvent(request);
    await request.response?.catch(() => undefined);
    expect(state.observations.slice(1)).toEqual([
      { event: "scenario-modified", scenario: "abac", outcome: "error" },
    ]);
  });

  it("records a failed scenario save when the network fails", async () => {
    using state = await setup();
    state.execute.mockRejectedValue(new Error("Offline"));
    const request = new AuthorizationRequestEvent(
      { method: "PUT", path: "/ability", body: "{}" },
      "save-ability",
    );
    state.authorization.dispatchEvent(request);
    await request.response?.catch(() => undefined);
    expect(state.observations.slice(1)).toEqual([
      { event: "scenario-modified", scenario: "abac", outcome: "error" },
    ]);
  });

  it("does not track background reads or restoring defaults", async () => {
    using state = await setup();
    state.execute.mockResolvedValue(Response.json({}));
    const read = new InspectorRequestEvent(
      { method: "GET", path: "/users" },
      "list-users",
      state.inspector.selection!,
    );
    state.inspector.dispatchEvent(read);
    await read.response;
    const restore = new AuthorizationRequestEvent(
      { method: "PUT", path: "/ability", body: JSON.stringify({ source: null }) },
      "restore-ability",
    );
    state.authorization.dispatchEvent(restore);
    await restore.response;
    expect(state.observations).toEqual([{ event: "scenario-used", scenario: "abac" }]);
  });
});

async function setup() {
  const execute = vi.spyOn(Client.prototype, "fetch");
  const observations: CaslObserveDetail[] = [];
  const screen = render(html`<casl-playground
      @casl-observe=${(event: CustomEvent<CaslObserveDetail>) => observations.push(event.detail)}
    ></casl-playground>`);
  const element = screen.container.querySelector("casl-playground")!;
  await element.updateComplete;
  const authorization = element.shadowRoot!.querySelector("casl-authorization")!;
  const inspector = element.shadowRoot!.querySelector("casl-request-inspector")!;
  return {
    execute,
    element,
    observations,
    authorization,
    inspector,
    [Symbol.dispose]() {
      screen.unmount();
      execute.mockRestore();
    },
  };
}
