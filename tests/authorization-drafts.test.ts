import { createMongoAbility } from "@casl/ability";
import { describe, expect, it, vi } from "vitest";
import type { RequestDraft } from "../src/ui/services/client.ts";
import { AuthorizationDrafts } from "../src/ui/playground/authorization-drafts.ts";
import { scenarios } from "../src/app/scenarios.ts";
import { json } from "../src/ui/shared/json.ts";

describe(AuthorizationDrafts.name, () => {
  it("preserves unsaved edits on refresh and synchronizes clean drafts with the applied policy", () => {
    const state = setup();
    expect(state.drafts.dirty).toBe(false);
    expect(state.view()).toMatchObject({
      source: state.defaults,
      draft: state.defaults,
      isDefault: true,
    });
    state.view().updateDraft("unsaved policy");
    state.drafts.load("first", { source: "external policy", isDefault: false });
    expect(state.view()).toMatchObject({ draft: "unsaved policy", source: "external policy", isDefault: false });
    expect(state.drafts.dirty).toBe(true);
    state.view().discard();
    expect(state.drafts.dirty).toBe(false);
    state.drafts.load("first", { source: "new policy", isDefault: false });
    expect(state.view().draft).toBe("new policy");
    state.select("second");
    expect(state.drafts.source).toBeNull();
    expect(state.view()).toMatchObject({ source: "", draft: "", isDefault: true });
    state.drafts.load("second", { source: state.defaults, isDefault: true });
    expect(state.drafts.dirty).toBe(false);
  });

  it("captures the submitted policy and preserves edits made while saving", async () => {
    const state = setup();
    state.view().updateDraft("submitted policy");
    state.request.mockImplementationOnce(async () => {
      expect(state.view().saving).toBe(true);
      await state.view().save();
      state.view().updateDraft("newer edit");
      return Response.json({});
    });
    await state.view().save();
    expect(state.request).toHaveBeenCalledExactlyOnceWith(
      { method: "PUT", path: "/ability", body: JSON.stringify({ source: "submitted policy" }, null, 2) },
      "save-ability",
    );
    expect(state.view()).toMatchObject({ draft: "newer edit", source: "saved policy", saving: false, status: "Ability applied to the UI, API, and PostgreSQL." });
    expect(state.drafts.dirty).toBe(true);
    state.view().discard();
    expect(state.drafts.dirty).toBe(false);
  });

  it("marks an unchanged submission clean after applying it", async () => {
    const state = setup();
    state.view().updateDraft("submitted policy");
    await state.view().save();
    expect(state.view().draft).toBe("saved policy");
    expect(state.drafts.dirty).toBe(false);
  });

  it("marks a saved source clean when rule evaluation fails", async () => {
    const state = setup();
    state.view().updateDraft("broken policy");
    state.applied.mockImplementationOnce(async () => {
      state.drafts.load("first", { source: "broken policy", isDefault: false, rulesEvaluationError: "Evaluation failed" });
    });
    await state.view().save();
    expect(state.view()).toMatchObject({
      source: "broken policy",
      draft: "broken policy",
      isDefault: false,
      status: "Ability source saved.",
    });
    expect(state.drafts.dirty).toBe(false);
  });

  it("ignores completion of a cancelled save after switching context", async () => {
    const state = setup();
    state.view().updateDraft("old draft");
    state.request.mockImplementationOnce(async () => {
      state.drafts.cancel();
      state.drafts.invalidate();
      state.select("second");
      state.drafts.load("second", { source: "second policy", isDefault: false });
      return Response.json({});
    });
    await state.view().save();
    expect(state.applied).not.toHaveBeenCalled();
    expect(state.view()).toMatchObject({ draft: "second policy", saving: false, error: "", status: "" });
  });

  it("keeps failed drafts editable and reports restore failures in the dialog", async () => {
    const state = setup();
    state.view().updateDraft("invalid policy");
    state.request.mockRejectedValue(new Error("Invalid policy"));
    await state.view().save();
    expect(state.view()).toMatchObject({ draft: "invalid policy", error: "Invalid policy", saving: false });
    state.view().updateDraft("fixed policy");
    expect(state.view().error).toBe("");
    await state.drafts.restore();
    expect(state.drafts.restoreState).toEqual({ busy: false, error: "Invalid policy" });
    expect(state.view().error).toBe("");
    state.view().restore();
    expect(state.drafts.restoreState.error).toBe("");
  });

  it("restores the default policy and discards unsaved edits", async () => {
    const state = setup();
    state.drafts.load("first", { source: "saved policy", isDefault: false });
    state.view().updateDraft("unsaved policy");
    await state.drafts.restore();
    expect(state.request).toHaveBeenCalledExactlyOnceWith(
      { method: "PUT", path: "/ability", body: json({ source: null }) },
      "restore-ability",
    );
    expect(state.view()).toMatchObject({
      draft: state.defaults,
      source: state.defaults,
      isDefault: true,
      status: "Default ability restored.",
    });
    expect(state.drafts.dirty).toBe(false);
  });

  function setup() {
    let scope = "first";
    const scenario = scenarios[3];
    const defaults = "default policy from the API";
    const request = vi.fn<(draft: RequestDraft, operation: string) => Promise<Response>>(
      async () => Response.json({}),
    );
    const applied = vi.fn(async (_response: Response, restore: boolean) => {
      drafts.load(scope, { source: restore ? defaults : "saved policy", isDefault: restore });
    });
    const drafts = new AuthorizationDrafts({
      scope: () => scope,
      ready: () => true,
      canSave: () => true,
      request,
      applied,
      update: vi.fn(),
    });
    const view = () => drafts.view({
      active: true,
      ready: true,
      ability: createMongoAbility(),
      entities: [],
      rootEntityTypes: [],
      scenario,
      theme: "auto",
      restore: vi.fn(),
      inspect: vi.fn(),
    });
    drafts.load(scope, { source: defaults, isDefault: true });
    return {
      drafts,
      request,
      applied,
      view,
      defaults,
      select(next: string) {
        scope = next;
      },
    };
  }
});
