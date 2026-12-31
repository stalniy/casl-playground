import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import { CaslPlayground } from "../../src/ui/playground/casl-playground.ts";
import { persistenceHeader } from "../../src/app/protocol.ts";
import { InspectorRequestEvent } from "../../src/ui/request-inspector/request-inspector.ts";

vi.mock("../../src/runtime/register", () => ({
  connectRuntime: async () => {
    throw new Error("Runtime unavailable in this test");
  },
}));

describe(CaslPlayground.name + " client context", () => {
  it("uses the configured API namespace initially and after an attribute change", async () => {
    using fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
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
    using fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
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
      const notifications = element.shadowRoot!.querySelector("casl-playground-layout")!
        .shadowRoot!.querySelector("casl-playground-notifications")!.shadowRoot!;
      expect(notifications.textContent).toContain("IndexedDB persistence failed.");
      fetch.mockResolvedValue(Response.json({}, { headers: { "x-casl-playground": "1", [persistenceHeader]: "ok" } }));
      await send();
      expect(notifications.textContent).not.toContain("IndexedDB persistence failed.");
    }
    finally {
      screen.unmount();
    }
  });
});
