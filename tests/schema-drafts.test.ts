import { describe, expect, it, vi } from "vitest";
import type { RequestDraft } from "../src/ui/services/client";
import { SchemaDrafts } from "../src/ui/playground/schema-drafts";

describe(SchemaDrafts.name, () => {
  it("retains edits across refresh and session changes, and clears all drafts on reset", () => {
    using state = setup();
    state.view().updateSql("edited SQL");
    state.load();
    expect(state.view().sql).toBe("edited SQL");
    state.select("second");
    state.load();
    state.view().updateSeeds("{\"notes\": []}");
    expect(state.view().seeds).toBe("{\"notes\": []}");
    state.select("first");
    state.load();
    expect(state.view().sql).toBe("edited SQL");
    state.drafts.reset();
    expect(state.view().busy).toBe(true);
    state.load();
    expect(state.view().sql).toBe("CREATE TABLE notes (id TEXT)");
    state.select("second");
    expect(state.view().busy).toBe(true);
  });

  it("refreshes readonly SQL from the API while retaining editable drafts", () => {
    using state = setup();
    state.view().updateSql("edited SQL");
    state.drafts.load("first", {
      sql: "server SQL",
      readonlySql: "updated readonly SQL",
      seeds: "{}",
    });
    expect(state.view()).toMatchObject({
      sql: "edited SQL",
      readonlySql: "updated readonly SQL",
    });
  });

  it("validates and applies the same captured schema even if the draft changes during validation", async () => {
    using state = setup();
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
    state.request.mockImplementationOnce(async () => {
      state.view().updateSql("changed while validating");
      return Response.json({});
    });
    await state.view().apply();
    expect(state.request.mock.calls.map(call => call[0])).toEqual([
      { method: "POST", path: "/model/validate", body: "{\n  \"sql\": \"CREATE TABLE notes (id TEXT)\",\n  \"seeds\": {}\n}" },
      { method: "PUT", path: "/model", body: "{\n  \"sql\": \"CREATE TABLE notes (id TEXT)\",\n  \"seeds\": {}\n}" },
    ]);
    expect(state.applied).toHaveBeenCalledExactlyOnceWith(expect.any(Response), "next");
    expect(state.view().status).toBe("Schema and seeds applied.");
  });

  it("does not apply to a new context after validation finishes for the previous one", async () => {
    using state = setup();
    const confirm = vi.fn(() => true);
    vi.stubGlobal("window", { confirm });
    state.request.mockImplementationOnce(async () => {
      state.select("second");
      state.load();
      return Response.json({});
    });
    await state.view().apply();
    expect(state.request).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    expect(state.applied).not.toHaveBeenCalled();
    expect(state.view()).toMatchObject({ busy: false, error: "", status: "" });
  });

  it("keeps failed drafts editable and reports invalid seeds without sending a request", async () => {
    using state = setup();
    state.view().updateSeeds("[]");
    await state.view().apply();
    expect(state.request).not.toHaveBeenCalled();
    expect(state.view()).toMatchObject({ busy: false, seeds: "[]", error: "Seeds must be JSON collections by table." });
    state.view().updateSeeds("{}");
    expect(state.view().error).toBe("");
  });
  it("reports one saving error for invalid seeds", async () => {
    using state = setup();
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
    state.view().updateSeeds("invalid JSON");
    await state.view().apply();
    expect(state.observe).toHaveBeenCalledExactlyOnceWith("error");
  });

  it("reports one saving error when validation fails", async () => {
    using state = setup();
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
    state.request.mockResolvedValueOnce(Response.json({ error: "Invalid SQL" }, { status: 400 }));
    await state.view().apply();
    expect(state.observe).toHaveBeenCalledExactlyOnceWith("error");
  });

  it("reports one saving error when saving fails", async () => {
    using state = setup();
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
    state.request.mockResolvedValueOnce(Response.json({}));
    state.request.mockResolvedValueOnce(Response.json({ error: "Save failed" }, { status: 500 }));
    await state.view().apply();
    expect(state.observe).toHaveBeenCalledExactlyOnceWith("error");
  });

  it("reports one saving error when the network fails", async () => {
    using state = setup();
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
    state.request.mockResolvedValueOnce(Response.json({}));
    state.request.mockRejectedValueOnce(new Error("Offline"));
    await state.view().apply();
    expect(state.observe).toHaveBeenCalledExactlyOnceWith("error");
  });

  it("records a persisted change once even if refreshing afterward fails", async () => {
    using state = setup();
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
    state.applied.mockRejectedValueOnce(new Error("Refresh failed"));
    await state.view().apply();
    expect(state.observe).toHaveBeenCalledExactlyOnceWith("success");
  });

  it("does not track seed generation or cancelled saves", async () => {
    using state = setup();
    vi.stubGlobal("window", { confirm: vi.fn(() => false) });
    await state.view().generate();
    await state.view().apply();
    expect(state.observe).not.toHaveBeenCalled();
  });

  function setup() {
    let scope = "first";
    const request = vi.fn<(draft: RequestDraft, operation: string) => Promise<Response>>(
      async () => Response.json({ sessionId: "next" }),
    );
    const applied = vi.fn(async () => {});
    const observe = vi.fn();
    const drafts = new SchemaDrafts({
      scope: () => scope,
      request,
      observe,
      applied,
      update: vi.fn(),
    });
    const load = () => drafts.load(scope, { sql: "CREATE TABLE notes (id TEXT)", readonlySql: "CREATE TABLE users (id TEXT)", seeds: "{}" });
    const view = () => drafts.view(true, "auto");
    load();
    expect(view().readonlySql).toBe("CREATE TABLE users (id TEXT)");
    return {
      drafts,
      request,
      observe,
      applied,
      load,
      view,
      [Symbol.dispose]() { vi.unstubAllGlobals(); },
      select(next: string) { scope = next; },
    };
  }
});
