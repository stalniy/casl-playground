import { expect, it, vi } from "vitest";
import * as compiler from "../src/auth/edited-ability";

it("compiles once while building rules for each identity, and recompiles edited source", async () => {
  const worker = { onmessage: undefined as unknown as (event: unknown) => void };
  const compile = vi.spyOn(compiler, "compileEditedAbility");
  vi.stubGlobal("self", worker);
  const source = `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
    export function rulesFor(user) {
      const { can, build } = new AbilityBuilder(createMongoAbility);
      can('read', 'Project', { tenantId: user.tenantId });
      return build();
    }`;
  try {
    await import("../src/runtime/ability-execution-worker");
    const evaluate = (source: string, tenantId: string) => {
      const port = { postMessage: vi.fn(), close: vi.fn() };
      worker.onmessage({
        data: { source, scenario: "abac", user: { id: "alice", tenantId } },
        ports: [port],
      });
      expect(port.close).toHaveBeenCalledOnce();
      return port.postMessage.mock.calls[0][0];
    };
    expect(evaluate(source, "tenant-1")).toMatchObject({
      rules: [{ conditions: { tenantId: "tenant-1" } }],
    });
    expect(evaluate(source, "tenant-2")).toMatchObject({
      rules: [{ conditions: { tenantId: "tenant-2" } }],
    });
    expect(compile).toHaveBeenCalledOnce();
    evaluate(source + "\n", "tenant-2");
    expect(compile).toHaveBeenCalledTimes(2);
    expect(evaluate("invalid", "tenant-2")).toMatchObject({ code: "invalid_source" });
    expect(evaluate(source, "tenant-1")).toHaveProperty("rules");
    expect(compile).toHaveBeenCalledTimes(4);
  }
  finally {
    compile.mockRestore();
    vi.unstubAllGlobals();
  }
});
