import { defaultSeeds } from "../../src/api/infrastructure/seeds/default-data";
import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import "monaco-editor/languages/features/typescript/tsMode.js";
import {
  Authorization,
  type AuthorizationView,
  type AuthorizationRequestEvent,
  type AuthorizationAppliedEvent,
} from "../../src/components/playground/authorization";
import { scenarios } from "../../src/scenarios";

const editedSource = "export const policy = 'edited';";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe(Authorization.name, () => {
  it("requests a save through DOM events and waits for the applied-policy refresh", async () => {
    using state = await setup();
    const request = vi.fn((event: Event) => {
      const save = event as AuthorizationRequestEvent;
      expect(save.detail).toEqual({
        draft: {
          method: "PUT",
          path: "/ability",
          body: JSON.stringify({ source: editedSource }, null, 2),
        },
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
    await state.edit(editedSource);
    expect(state.element.dirty).toBe(true);
    await state.screen.getByRole("button", { name: "Save & apply" }).click();
    await expect.poll(() => applied.mock.calls.length).toBe(1);
    expect(request).toHaveBeenCalledOnce();
    expect(state.element.busy).toBe(true);
    state.element.load("first", editedSource);
    refresh.resolve();
    await expect.poll(() => state.element.busy).toBe(false);
    expect(state.element.dirty).toBe(false);
    await expect.element(state.screen.getByRole("status")).toHaveTextContent(
      "Ability applied to the UI, API, and PostgreSQL.",
    );
  });

  it("blocks saving until the latest draft has no TypeScript issues", async () => {
    using state = await setup();
    const request = vi.fn();
    state.element.addEventListener("authorization-request", request);
    await state.edit(editedSource);
    const save = state.screen.getByRole("button", { name: "Save & apply" });
    await expect.element(save).toBeEnabled();

    for (const invalid of ["export const policy: string = 1;", "export const policy = ;"]) {
      state.element.shadowRoot!.querySelector("casl-ability-editor")!.dispatchEvent(
        new CustomEvent("ability-input", { detail: invalid }),
      );
      save.element().dispatchEvent(new MouseEvent("click"));
      await expect.element(save).toBeDisabled();
      await expect.element(state.screen.getByRole("status")).toHaveTextContent(
        "Fix the TypeScript issues in the ability source before saving.",
      );
      expect(request).not.toHaveBeenCalled();
      await state.edit(editedSource);
      await expect.element(save).toBeEnabled();
    }
  });

  it("rechecks the draft when the generated schema changes", async () => {
    using state = await setup();
    const view = state.element.view;
    const entities = [{ name: "Project", table: "projects", columns: [], key: [], foreignKeys: [] }];
    state.element.view = { ...view, entities, rootEntityTypes: entities };
    await state.edit(
      "import type { EntityTypes } from './schema'; export const subject: keyof EntityTypes = 'Project';",
    );
    const save = state.screen.getByRole("button", { name: "Save & apply" });
    await expect.element(save).toBeEnabled();

    state.element.view = { ...state.element.view, rootEntityTypes: [] };
    await expect.element(save).toBeDisabled();
    await expect.element(state.screen.getByRole("status")).toHaveTextContent(
      "Fix the TypeScript issues in the ability source before saving.",
    );

    state.element.view = { ...state.element.view, rootEntityTypes: entities };
    await expect.element(save).toBeEnabled();
  });

  it("ignores a pending response after disconnection", async () => {
    using state = await setup();
    const response = deferred<Response>();
    state.element.addEventListener("authorization-request", (event) => {
      (event as AuthorizationRequestEvent).response = response.promise;
    });
    const applied = vi.fn();
    state.element.addEventListener("authorization-applied", applied);
    await state.edit(editedSource);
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
