import { html } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import { CaslPlayground } from "../../src/components/playground/casl-playground";
import { persistenceHeader } from "../../src/runtime/protocol";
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

  it("displays a persistence warning without treating the request as failed", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({}, { headers: { "x-casl-playground": "1", [persistenceHeader]: "failed" } }),
    );
    const screen = render(html`<casl-playground session="test"></casl-playground>`);
    try {
      const element = screen.container.querySelector("casl-playground")!;
      await element.updateComplete;
      const inspector = element.shadowRoot!.querySelector("casl-request-inspector")!;
      const send = async () => {
        const request = new InspectorRequestEvent(
          { method: "GET", path: "/users" },
          "list-users",
          inspector.selection!,
        );
        inspector.dispatchEvent(request);
        expect((await request.response)?.ok).toBe(true);
        await element.updateComplete;
      };
      await send();
      expect(element.shadowRoot!.textContent).toContain("IndexedDB persistence failed.");
      fetch.mockResolvedValue(Response.json({}, { headers: { "x-casl-playground": "1", [persistenceHeader]: "ok" } }));
      await send();
      expect(element.shadowRoot!.textContent).not.toContain("IndexedDB persistence failed.");
    }
    finally {
      screen.unmount();
    }
  });
});
