import { html } from "lit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import { execute } from "../../src/app/client";
import { CaslPlayground, type CaslObserveDetail } from "../../src/components/playground/casl-playground";
import { AuthorizationRequestEvent } from "../../src/components/playground/authorization";
import { InspectorRequestEvent } from "../../src/components/request-inspector/request-inspector";

vi.mock("../../src/runtime/register", () => ({
  connectRuntime: async () => { throw new Error("Runtime unavailable in this test"); },
}));
vi.mock("../../src/app/client", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/app/client")>(),
  execute: vi.fn(),
}));

async function setup() {
  const observations: CaslObserveDetail[] = [];
  const screen = render(html`<casl-playground
      @casl-observe=${(event: CustomEvent<CaslObserveDetail>) => observations.push(event.detail)}
    ></casl-playground>`);
  const element = screen.container.querySelector("casl-playground")!;
  await element.updateComplete;
  const authorization = element.shadowRoot!.querySelector("casl-authorization")!;
  const inspector = element.shadowRoot!.querySelector("casl-request-inspector")!;
  return {
    element,
    observations,
    authorization,
    inspector,
    [Symbol.dispose]() { screen.unmount(); },
  };
}

beforeEach(() => {
  vi.mocked(execute).mockReset();
});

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
    vi.mocked(execute).mockResolvedValue(Response.json({}));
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

  it.each([200, 400, 500, "network"] as const)("records scenario saving outcome for %s", async (status) => {
    using state = await setup();
    if (status === "network") vi.mocked(execute).mockRejectedValue(new Error("Offline"));
    else vi.mocked(execute).mockResolvedValue(Response.json({}, { status }));
    const request = new AuthorizationRequestEvent(
      { method: "PUT", path: "/ability", body: "{}" },
      "save-ability",
    );
    state.authorization.dispatchEvent(request);
    await request.response?.catch(() => undefined);
    expect(state.observations.slice(1)).toEqual([
      { event: "scenario-modified", scenario: "abac", outcome: status === 200 ? "success" : "error" },
    ]);
  });

  it("does not track background reads or restoring defaults", async () => {
    using state = await setup();
    vi.mocked(execute).mockResolvedValue(Response.json({}));
    const read = new InspectorRequestEvent(
      { method: "GET", path: "/users" },
      "list-users",
      state.inspector.selection!,
    );
    state.inspector.dispatchEvent(read);
    await read.response;
    const restore = new AuthorizationRequestEvent({ method: "DELETE", path: "/ability" }, "restore-ability");
    state.authorization.dispatchEvent(restore);
    await restore.response;
    expect(state.observations).toEqual([{ event: "scenario-used", scenario: "abac" }]);
  });
});
