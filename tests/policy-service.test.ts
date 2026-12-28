import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { PolicyService, type PolicyStoreValues } from "../src/api/app/services/PolicyService";
import { SessionStore } from "../src/api/app/SessionStore";
import { defaultAbilitySource } from "../src/api/app/defaultAbilitySource";
import type { DbAdapter } from "../src/api/infra/db/createDbAdapter";
import { PolicyRepository } from "../src/api/infra/repositories/PolicyRepository";

type EmptyQuery = (...args: Parameters<DbAdapter["query"]>) => Promise<{
  rows: never[];
  fields: never[];
}>;

describe(PolicyService.name, () => {
  it("loads missing policies once and caches the compiled default source", async () => {
    const { query, service } = setup();
    const first = await service.load("abac");
    const second = await service.load("abac");

    expect(query).toHaveBeenCalledExactlyOnceWith(
      "SELECT source FROM playground_policy WHERE scenario_id = $1",
      ["abac"],
    );
    expect(first).toEqual({
      source: defaultAbilitySource("abac"),
      edited: false,
      createAbility: expect.any(Function),
    });
    expect(second.createAbility).toBe(first.createAbility);
  });

  it("reuses factories across scenarios and invalidates only the deleted source", async () => {
    const { query, repository, service } = setup();
    const source = "export function defineAbility() { throw new Error('Evaluation only'); }";
    const findSource = vi.spyOn(repository, "findSource").mockResolvedValue(source);
    resultValue(await service.save("abac", source));
    resultValue(await service.save("rbac", source));
    const abac = await service.load("abac");
    const rbac = await service.load("rbac");
    expect(abac.createAbility).toBe(rbac.createAbility);
    query.mockClear();
    findSource.mockClear();
    findSource.mockResolvedValueOnce(null);

    await service.clear("abac");
    const restored = await service.load("abac");
    const unchanged = await service.load("rbac");

    expect(query).toHaveBeenCalledExactlyOnceWith(
      "DELETE FROM playground_policy WHERE scenario_id = $1",
      ["abac"],
    );
    expect(findSource).toHaveBeenCalledExactlyOnceWith("abac");
    expect(restored).toMatchObject({ source: defaultAbilitySource("abac"), edited: false });
    expect(unchanged).toEqual(rbac);
    expect(unchanged.createAbility).toBe(abac.createAbility);
  });

  it("recompiles source content evicted from the factory namespace", async () => {
    const { repository, service } = setup(1);
    const findSource = vi.spyOn(repository, "findSource").mockResolvedValue(null);
    const first = await service.load("abac");
    await service.load("rbac");
    const reloaded = await service.load("abac");

    expect(reloaded.source).toBe(first.source);
    expect(reloaded.createAbility).not.toBe(first.createAbility);
    expect(findSource.mock.calls).toEqual([["abac"], ["rbac"]]);
  });

  it("saves policies without executing user branches or querying entity tables", async () => {
    const { query, service } = setup();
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
    const { query, service } = setup();
    await expect(service.save("abac", "export function defineAbility( {")).resolves.toMatchObject({ ok: false });
    expect(query).not.toHaveBeenCalled();
  });
});

function setup(factoryCapacity = 32) {
  const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
  const repository = new PolicyRepository({ query });
  const store = new SessionStore<PolicyStoreValues>({
    policySources: 5,
    abilityFactories: factoryCapacity,
  });
  return { query, repository, service: new PolicyService(repository, store) };
}
