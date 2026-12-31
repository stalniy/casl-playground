import { resultValue } from "./result-value.ts";
import { describe, expect, it, vi } from "vitest";
import { PolicyService, type PolicyStoreValues } from "../src/api/app/services/PolicyService.ts";
import { getDefaultAbilitySource as defaultAbilitySource } from "../src/app/scenarios.ts";
import { SessionStore } from "../src/api/infra/SessionStore.ts";
import type { DbAdapter } from "../src/api/infra/db/createDbAdapter.ts";
import { PolicyRepository } from "../src/api/infra/repositories/PolicyRepository.ts";

type EmptyQuery = (...args: Parameters<DbAdapter["query"]>) => Promise<{
  rows: never[];
  fields: never[];
}>;

describe(PolicyService.name, () => {
  it("fetches the active policy on each read and caches the compiled default source", async () => {
    const { repository, service } = setup();
    const findSource = vi.spyOn(repository, "findSource").mockResolvedValue(null);
    const first = await service.load("abac");
    const second = await service.load("abac");

    expect(findSource.mock.calls).toEqual([["abac"], ["abac"]]);
    expect(first).toEqual({
      source: defaultAbilitySource("abac"),
      isDefault: true,
      createAbility: expect.any(Function),
    });
    expect(second.createAbility).toBe(first.createAbility);
  });

  it("reuses factories across scenarios even when one policy resets", async () => {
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

    resultValue(await service.save("abac", null));
    const restored = await service.load("abac");
    const unchanged = await service.load("rbac");

    expect(query).toHaveBeenCalledExactlyOnceWith(
      `UPDATE "casl-playground".playground_policy SET source = $2 WHERE scenario_id = $1`,
      ["abac", null],
    );
    expect(findSource.mock.calls).toEqual([["abac"], ["rbac"]]);
    expect(restored).toMatchObject({ source: defaultAbilitySource("abac"), isDefault: true });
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
    expect(findSource.mock.calls).toEqual([["abac"], ["rbac"], ["abac"]]);
  });

  it("saves policies without executing user branches or querying entity tables", async () => {
    const { query, service } = setup();
    const source = `export function defineAbility() {
      throw new Error('This branch must only run when evaluating permissions');
    }`;
    await expect(service.save("abac", source)).resolves.toEqual({ ok: true, value: { source } });
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]).toEqual([
      `UPDATE "casl-playground".playground_policy SET source = $2 WHERE scenario_id = $1`,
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
    abilityFactories: factoryCapacity,
  });
  return { query, repository, service: new PolicyService(repository, store) };
}
