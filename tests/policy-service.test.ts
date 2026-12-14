import { describe, expect, it, vi } from "vitest";
import { policyService } from "../src/api/services/policy";
import { SessionCache } from "../src/api/services/session-cache";
import type { DbAdapter } from "../src/api/db/createDbAdapter";
import { scenarios } from "../src/scenarios";

type EmptyQuery = (...args: Parameters<DbAdapter["query"]>) => Promise<{
  rows: never[];
  fields: never[];
}>;

describe(policyService, () => {
  it("loads missing policies once and uses the scenario factory", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const cache = new SessionCache();
    const service = policyService(query, vi.fn(), cache);
    const scenario = scenarios.find(scenario => scenario.id === "abac")!;

    await service.load(scenario.id);
    await service.load(scenario.id);

    expect(query).toHaveBeenCalledExactlyOnceWith(
      "SELECT source FROM playground_policy WHERE scenario_id = $1",
      [scenario.id],
    );
    expect(service.sourceFor(scenario.id)).toBeNull();
    expect(cache.abilityFor(scenario)).toBe(scenario.ability);
  });

  it("clears only the selected policy and keeps other factories cached", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const commit = vi.fn();
    const cache = new SessionCache();
    const service = policyService(query, commit, cache);
    const source = "export function rulesFor() { throw new Error('Evaluation only'); }";
    await service.save("abac", source);
    await service.save("rbac", source);
    const rbac = scenarios.find(scenario => scenario.id === "rbac")!;
    const factory = cache.abilityFor(rbac);
    query.mockClear();
    commit.mockClear();

    await service.clear("abac");
    await service.load("abac");
    await service.load("rbac");

    expect(query).toHaveBeenCalledExactlyOnceWith(
      "DELETE FROM playground_policy WHERE scenario_id = $1",
      ["abac"],
    );
    expect(service.sourceFor("abac")).toBeNull();
    expect(service.sourceFor("rbac")).toBe(source);
    expect(cache.abilityFor(rbac)).toBe(factory);
    expect(commit).toHaveBeenCalledOnce();
  });

  it("saves policies without executing user branches or querying entity tables", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const commit = vi.fn();
    const service = policyService(query, commit, new SessionCache());
    const source = `export function rulesFor() {
      throw new Error('This branch must only run when evaluating permissions');
    }`;
    await expect(service.save("abac", source)).resolves.toEqual({ source });
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]).toEqual([
      expect.stringContaining("INSERT INTO playground_policy"),
      ["abac", source],
    ]);
    expect(commit).toHaveBeenCalledOnce();
  });

  it("rejects sources that cannot compile before persisting them", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const service = policyService(query, vi.fn(), new SessionCache());
    await expect(service.save("abac", "export function rulesFor( {")).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
});
