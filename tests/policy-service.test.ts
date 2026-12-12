import { describe, expect, it, vi } from "vitest";
import { policyService } from "../src/api/services/policy";
import type { DbAdapter } from "../src/api/db/createDbAdapter";

type EmptyQuery = (...args: Parameters<DbAdapter["query"]>) => Promise<{
  rows: never[];
  fields: never[];
}>;

describe(policyService, () => {
  it("saves policies without executing user branches or querying entity tables", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const commit = vi.fn();
    const service = await policyService(query, "abac", commit);
    const source = `export function rulesFor() {
      throw new Error('This branch must only run when evaluating permissions');
    }`;
    await expect(service.save(source)).resolves.toEqual({ source });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain("SELECT source FROM playground_policy");
    expect(query.mock.calls[1]).toEqual([
      expect.stringContaining("INSERT INTO playground_policy"),
      ["abac", source],
    ]);
    expect(commit).toHaveBeenCalledOnce();
  });

  it("rejects sources that cannot compile before persisting them", async () => {
    const query = vi.fn<EmptyQuery>(async () => ({ rows: [], fields: [] }));
    const service = await policyService(query, "abac", vi.fn());
    await expect(service.save("export function rulesFor( {")).rejects.toThrow();
    expect(query).toHaveBeenCalledOnce();
  });
});
