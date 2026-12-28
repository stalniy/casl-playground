import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { PolicyService } from "../src/api/app/services/PolicyService";
import { SessionCache } from "../src/api/app/session-cache";
import type { DbAdapter } from "../src/api/infra/db/createDbAdapter";
import { PolicyRepository } from "../src/api/infra/repositories/PolicyRepository";
import { scenarios } from "../src/app/scenarios";

type EmptyQuery = (...args: Parameters<DbAdapter["query"]>) => Promise<{
  rows: never[];
  fields: never[];
}>;

describe(PolicyService.name, () => {
  it("loads missing policies once and caches the compiled default source", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const cache = new SessionCache();
    const service = new PolicyService(new PolicyRepository({ query }), cache);
    const scenario = scenarios.find(scenario => scenario.id === "abac")!;

    await service.load(scenario.id);
    const factory = cache.abilityFor(scenario);
    await service.load(scenario.id);

    expect(query).toHaveBeenCalledExactlyOnceWith(
      "SELECT source FROM playground_policy WHERE scenario_id = $1",
      [scenario.id],
    );
    expect(service.sourceFor(scenario.id)).toBeNull();
    expect(cache.abilityFor(scenario)).toBe(factory);
  });

  it("clears only the selected policy and keeps other factories cached", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const cache = new SessionCache();
    const service = new PolicyService(new PolicyRepository({ query }), cache);
    const source = "export function defineAbility() { throw new Error('Evaluation only'); }";
    resultValue(await service.save("abac", source));
    resultValue(await service.save("rbac", source));
    const rbac = scenarios.find(scenario => scenario.id === "rbac")!;
    const factory = cache.abilityFor(rbac);
    query.mockClear();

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
  });

  it("saves policies without executing user branches or querying entity tables", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const service = new PolicyService(new PolicyRepository({ query }), new SessionCache());
    const source = `export function defineAbility() {
      throw new Error('This branch must only run when evaluating permissions');
    }`;
    await expect(service.save("abac", source)).resolves.toEqual({ ok: true, value: { source } });
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]).toEqual([
      expect.stringContaining("INSERT INTO playground_policy"),
      ["abac", source],
    ]);
  });

  it("rejects sources that cannot compile before persisting them", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const service = new PolicyService(new PolicyRepository({ query }), new SessionCache());
    await expect(service.save("abac", "export function defineAbility( {")).resolves.toMatchObject({ ok: false });
    expect(query).not.toHaveBeenCalled();
  });
});
