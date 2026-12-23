import { defaultSeeds } from "../../src/api/services/seeds/default-data";
import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import {
  Authorization,
  type AuthorizationView,
  type AuthorizationRequestEvent,
  type AuthorizationAppliedEvent,
} from "../../src/components/playground/authorization";
import { scenarios } from "../../src/scenarios";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function setup() {
  const scenario = scenarios[3];
  const screen = render(html`<casl-authorization .view=${{
    active: true,
    ready: true,
    blocked: false,
    scope: "first",
    ability: scenario.ability(defaultSeeds.users[0]),
    entities: [],
    rootEntityTypes: [],
    scenario,
    theme: "auto",
  } satisfies AuthorizationView}></casl-authorization>`);
  const element = screen.container.querySelector("casl-authorization")!;
  await element.updateComplete;
  element.load("first", null);
  await element.updateComplete;
  return {
    screen,
    element,
    async edit(source: string) {
      element.shadowRoot!.querySelector("casl-ability-editor")!.dispatchEvent(
        new CustomEvent("ability-input", { detail: source }),
      );
      await element.updateComplete;
    },
    [Symbol.dispose]() { screen.unmount(); },
  };
}

describe(Authorization.name, () => {
  it("requests a save through DOM events and waits for the applied-policy refresh", async () => {
    using state = await setup();
    const request = vi.fn((event: Event) => {
      const save = event as AuthorizationRequestEvent;
      expect(save.detail).toEqual({
        draft: { method: "PUT", path: "/ability", body: JSON.stringify({ source: "edited policy" }, null, 2) },
        operation: "save-ability",
      });
      save.response = Promise.resolve(Response.json({}));
    });
    const refresh = deferred<void>();
    const applied = vi.fn((event: Event) => {
      (event as AuthorizationAppliedEvent).completion = refresh.promise;
    });
    state.screen.container.addEventListener("authorization-request", request);
    state.screen.container.addEventListener("authorization-applied", applied);
    await state.edit("edited policy");
    expect(state.element.dirty).toBe(true);
    await state.screen.getByRole("button", { name: "Save & apply" }).click();
    await expect.poll(() => applied.mock.calls.length).toBe(1);
    expect(request).toHaveBeenCalledOnce();
    expect(state.element.busy).toBe(true);
    state.element.load("first", "edited policy");
    refresh.resolve();
    await expect.poll(() => state.element.busy).toBe(false);
    expect(state.element.dirty).toBe(false);
    await expect.element(state.screen.getByRole("status")).toHaveTextContent(
      "Ability applied to the UI, API, and PostgreSQL.",
    );
  });

  it("ignores a pending response after disconnection", async () => {
    using state = await setup();
    const response = deferred<Response>();
    state.element.addEventListener("authorization-request", (event) => {
      (event as AuthorizationRequestEvent).response = response.promise;
    });
    const applied = vi.fn();
    state.element.addEventListener("authorization-applied", applied);
    await state.edit("edited policy");
    await state.screen.getByRole("button", { name: "Save & apply" }).click();
    state.element.remove();
    response.resolve(Response.json({}));
    await response.promise;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(state.element.busy).toBe(false);
    expect(applied).not.toHaveBeenCalled();
  });

  it("allows the parent to cancel scenario selection and restores the picker value", async () => {
    using state = await setup();
    const select = state.element.shadowRoot!.querySelector("casl-scenario-picker")!
      .shadowRoot!.querySelector("select")!;
    const selection = vi.fn((event: Event) => event.preventDefault());
    state.screen.container.addEventListener("scenario-select", selection);
    select.value = "rbac";
    select.dispatchEvent(new Event("change"));
    expect(selection).toHaveBeenCalledOnce();
    expect(select.value).toBe(state.element.view.scenario.id);
  });

  it("requests the restore dialog through a DOM event", async () => {
    using state = await setup();
    state.element.load("first", "saved policy");
    const restore = vi.fn();
    state.screen.container.addEventListener("authorization-restore", restore);
    await state.screen.getByRole("button", { name: "Restore default" }).click();
    expect(restore).toHaveBeenCalledOnce();
  });
});
