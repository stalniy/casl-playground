import { beforeEach, expect, it, vi } from "vitest";
import { maxAbilitySourceLength } from "../src/auth/evaluation";

const transpile = vi.hoisted(() => vi.fn());
vi.mock("../src/components/playground/monaco-typescript", () => ({
  transpileTypeScript: transpile,
}));

beforeEach(() => {
  vi.resetModules();
  transpile.mockReset();
});

it("shares transpilation across simultaneous identities and bounds the source cache", async () => {
  const { transpileAbility } = await import("../src/runtime/ability-transpilation");
  transpile.mockImplementation(async source => `emitted ${source}`);
  expect(await Promise.all([transpileAbility("one"), transpileAbility("one")]))
    .toEqual(["emitted one", "emitted one"]);
  expect(transpile).toHaveBeenCalledOnce();
  for (let index = 0; index < 8; index++) await transpileAbility(String(index));
  await transpileAbility("one");
  expect(transpile).toHaveBeenCalledTimes(10);
});

it("rejects oversized source before transpiling and retries failed transpilation", async () => {
  const { transpileAbility } = await import("../src/runtime/ability-transpilation");
  await expect(transpileAbility("x".repeat(maxAbilitySourceLength + 1)))
    .rejects.toMatchObject({ code: "invalid_source" });
  expect(transpile).not.toHaveBeenCalled();
  transpile.mockRejectedValueOnce(new Error("Syntax error (2:3)"));
  await expect(transpileAbility("broken"))
    .rejects.toMatchObject({ code: "invalid_source", message: "Syntax error (2:3)" });
  transpile.mockResolvedValueOnce("fixed");
  expect(await transpileAbility("broken")).toBe("fixed");
});
