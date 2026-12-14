import { html } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import { CaslPlayground } from "../../src/components/playground/casl-playground";
import { InspectorRequestEvent } from "../../src/components/request-inspector/request-inspector";

vi.mock("../../src/runtime/register", () => ({
  connectRuntime: async () => { throw new Error("Runtime unavailable in this test"); },
}));

afterEach(() => vi.restoreAllMocks());

describe(CaslPlayground.name + " client context", () => {
  it("uses the configured API namespace initially and after an attribute change", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({}, { headers: { "x-casl-playground": "1" } }));
    const screen = render(html`<casl-playground api-base="/host/api"></casl-playground>`);
    try {
      const element = screen.container.querySelector("casl-playground")!;
      await element.updateComplete;
      const inspector = element.shadowRoot!.querySelector("casl-request-inspector")!;
      for (const base of ["/host/api", "/nested/api/casl-playground"]) {
        element.setAttribute("api-base", base);
        await element.updateComplete;
        const request = new InspectorRequestEvent(
          { method: "GET", path: "/users" },
          "list-users",
          inspector.selection!,
        );
        inspector.dispatchEvent(request);
        await request.response;
        expect(String(fetch.mock.lastCall![0])).toBe(`${location.origin}${base}/users`);
      }
    }
    finally {
      screen.unmount();
    }
  });
});
