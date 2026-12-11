import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scenarios } from "../src/scenarios";
import { evaluationDeadline } from "../src/auth/evaluation";

const transpile = vi.hoisted(() => vi.fn());
vi.mock("../src/runtime/ability-transpilation", () => ({ transpileAbility: transpile }));

const postMessage = vi.fn();
const terminate = vi.fn();
const workers = vi.fn();
const ports: {
  onmessage?: (event: { data: unknown }) => void;
  close: ReturnType<typeof vi.fn>;
}[] = [];

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  ports.length = 0;
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("Worker", class {
    constructor() { workers(); }
    postMessage = postMessage;
    terminate = terminate;
  });
  vi.stubGlobal("MessageChannel", class {
    port1 = { onmessage: undefined, close: vi.fn() };
    port2 = { close: vi.fn() };
    constructor() { ports.push(this.port1, this.port2); }
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("sends emitted JavaScript to the isolated worker and reuses it across identities", async () => {
  const { executeAbility } = await import("../src/runtime/ability-execution");
  transpile.mockResolvedValue("emitted JavaScript");
  const user = scenarios[3].seed.identities[0];
  for (let index = 0; index < 2; index++) {
    const result = executeAbility("typed source", "abac", user, "/api");
    await Promise.resolve();
    expect(postMessage).toHaveBeenLastCalledWith({
      javascript: "emitted JavaScript",
      scenario: "abac",
      user,
    }, [ports[index * 2 + 1]]);
    ports[index * 2].onmessage!({ data: { rules: [] } });
    expect(await result).toEqual([]);
  }
  expect(workers).toHaveBeenCalledOnce();
  expect(terminate).not.toHaveBeenCalled();
});

it.each(["abort", "timeout"])("does not start execution after %s during transpilation", async (reason) => {
  const { executeAbility } = await import("../src/runtime/ability-execution");
  let emit!: (javascript: string) => void;
  transpile.mockReturnValue(new Promise<string>((resolve) => {
    emit = resolve;
  }));
  const controller = new AbortController();
  const result = executeAbility("source", "abac", scenarios[3].seed.identities[0], "/api", controller.signal);
  const rejected = expect(result).rejects.toMatchObject({
    code: reason === "abort" ? "worker_unavailable" : "evaluation_timeout",
  });
  if (reason === "abort") controller.abort();
  else await vi.advanceTimersByTimeAsync(evaluationDeadline);
  await rejected;
  emit("late JavaScript");
  await Promise.resolve();
  expect(workers).not.toHaveBeenCalled();
  expect(ports.every(port => port.close.mock.calls.length === 1)).toBe(true);
});

it("keeps the same worker across source edits and policy failures", async () => {
  const { executeAbility } = await import("../src/runtime/ability-execution");
  transpile.mockImplementation(async source => source);
  const user = scenarios[3].seed.identities[0];
  for (const [index, source] of ["original", "edited", "invalid", "edited"].entries()) {
    const result = executeAbility(source, "abac", user, "/api");
    const settled = result.then(rules => ({ rules }), error => ({ error }));
    await Promise.resolve();
    ports[index * 2].onmessage!({
      data: source === "invalid" ? { error: "Invalid policy", code: "invalid_source" } : { rules: [] },
    });
    if (source === "invalid")
      expect(await settled).toMatchObject({ error: { code: "invalid_source" } });
    else expect(await settled).toEqual({ rules: [] });
  }
  expect(workers).toHaveBeenCalledOnce();
  expect(terminate).not.toHaveBeenCalled();
});

it("shares a persistent worker between overlapping requests with independent replies", async () => {
  const { executeAbility } = await import("../src/runtime/ability-execution");
  transpile.mockResolvedValue("JavaScript");
  const user = scenarios[3].seed.identities[0];
  const first = executeAbility("source", "abac", user, "/api");
  const second = executeAbility("source", "abac", user, "/api");
  await Promise.resolve();
  expect(workers).toHaveBeenCalledOnce();
  ports[2].onmessage!({ data: { rules: [] } });
  expect(await second).toEqual([]);
  ports[0].onmessage!({ data: { rules: [] } });
  expect(await first).toEqual([]);
  expect(terminate).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("pagehide"));
  expect(terminate).toHaveBeenCalledOnce();
});

it("rejects all pending requests when a worker times out and starts a replacement", async () => {
  const { executeAbility } = await import("../src/runtime/ability-execution");
  transpile.mockResolvedValue("JavaScript");
  const user = scenarios[3].seed.identities[0];
  const first = executeAbility("source", "abac", user, "/api");
  const second = executeAbility("source", "abac", user, "/api");
  const rejected = Promise.all([
    expect(first).rejects.toMatchObject({ code: "evaluation_timeout" }),
    expect(second).rejects.toMatchObject({ code: "evaluation_timeout" }),
  ]);
  await vi.advanceTimersByTimeAsync(evaluationDeadline);
  await rejected;
  expect(terminate).toHaveBeenCalledOnce();
  const retry = executeAbility("source", "abac", user, "/api");
  await Promise.resolve();
  ports[4].onmessage!({ data: { rules: [] } });
  expect(await retry).toEqual([]);
  expect(workers).toHaveBeenCalledTimes(2);
});

it("keeps scenarios and cache keys in separate workers", async () => {
  const { executeAbility } = await import("../src/runtime/ability-execution");
  transpile.mockResolvedValue("JavaScript");
  const user = scenarios[3].seed.identities[0];
  for (const [index, [scenario, cacheKey]] of [
    ["abac", "preview"],
    ["rbac", "preview"],
    ["abac", "session"],
    ["abac", "preview"],
  ].entries()) {
    const result = executeAbility("source", scenario as "abac" | "rbac", user, "/api", undefined, cacheKey);
    await Promise.resolve();
    ports[index * 2].onmessage!({ data: { rules: [] } });
    expect(await result).toEqual([]);
  }
  expect(workers).toHaveBeenCalledTimes(3);
  expect(terminate).not.toHaveBeenCalled();
});
