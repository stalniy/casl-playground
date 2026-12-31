import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import { SessionActions, type SessionActionsView } from "../../src/ui/playground/session-actions.ts";

describe(SessionActions.name, () => {
  it("confirms a reset, displays a failure, and refreshes the session on retry", async () => {
    using state = await setup();
    const failed = Response.json({ error: "Reset failed" }, { status: 500 });
    const successful = new Response(null, { status: 204 });
    state.request.mockResolvedValueOnce(failed).mockResolvedValueOnce(successful);
    await state.screen.getByRole("button", { name: "Reset session" }).click();
    expect(state.request).not.toHaveBeenCalled();
    expect(state.beforeOpen).toHaveBeenCalledOnce();

    const confirm = state.screen.getByRole("button", { name: "Confirm reset" });
    await confirm.click();
    await expect.element(state.screen.getByRole("alert")).toHaveTextContent("500 · Reset failed");
    expect(state.reset).not.toHaveBeenCalled();
    expect(state.selectResponse).toHaveBeenCalledWith(failed);

    await confirm.click();
    await expect.element(confirm).not.toBeInTheDocument();
    expect(state.request).toHaveBeenNthCalledWith(2, { method: "POST", path: "/reset-all" }, "reset-all");
    expect(state.selectResponse).toHaveBeenCalledWith(successful);
    expect(state.reset).toHaveBeenCalledOnce();
  });

  it("ignores a reset response after the selection changes", async () => {
    using state = await setup();
    let resolve!: (response: Response) => void;
    const response = new Promise<Response>((done) => {
      resolve = done;
    });
    state.request.mockReturnValue(response);
    await state.screen.getByRole("button", { name: "Reset session" }).click();
    await state.screen.getByRole("button", { name: "Confirm reset" }).click();
    expect(state.element.busy).toBe(true);
    state.element.cancel();
    resolve(new Response(null, { status: 204 }));
    await response;
    const dialog = state.element.shadowRoot!.querySelector("casl-confirmation-dialog")!;
    await expect.poll(() => dialog.shadowRoot!.querySelector("dialog")?.open).toBe(false);
    expect(state.element.busy).toBe(false);
    expect(state.selectResponse).not.toHaveBeenCalled();
    expect(state.reset).not.toHaveBeenCalled();
  });

  it("reports a failed database download", async () => {
    using state = await setup();
    state.request.mockResolvedValue(Response.json({ error: "Download failed" }, { status: 500 }));
    await state.screen.getByRole("button", { name: "Download SQL" }).click();
    await expect.poll(() => state.reportError.mock.lastCall).toEqual(["500 · Download failed"]);
    expect(state.request).toHaveBeenCalledWith({ method: "GET", path: "/database" }, "download");
  });
});

async function setup() {
  const request = vi.fn<SessionActionsView["request"]>();
  const selectResponse = vi.fn();
  const reset = vi.fn(async () => {});
  const reportError = vi.fn();
  const beforeOpen = vi.fn();
  const screen = render(html`<casl-session-actions .view=${{
    ready: true,
    blocked: false,
    request,
    selectResponse,
    reset,
    reportError,
    beforeOpen,
  } satisfies SessionActionsView}></casl-session-actions>`);
  const element = screen.container.querySelector("casl-session-actions")!;
  await element.updateComplete;
  return {
    screen,
    element,
    request,
    selectResponse,
    reset,
    reportError,
    beforeOpen,
    [Symbol.dispose]() {
      screen.unmount();
    },
  };
}
