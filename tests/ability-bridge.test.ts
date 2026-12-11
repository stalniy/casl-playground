import { afterEach, expect, it, vi } from "vitest";
import { requestEvaluator } from "../src/runtime/ability-bridge";
import { scenarios } from "../src/scenarios";

const user = scenarios[3].seed.identities[0];
const rules = [{ action: "read", subject: "Project" }];
const channels: MessagePort[] = [];
afterEach(() => {
  channels.forEach(port => port.close());
  channels.length = 0;
  vi.useRealTimers();
});
function bridge(reply?: (job: { id: string; user: typeof user }, port: MessagePort) => void) {
  const postMessage = vi.fn((job, ports) => {
    channels.push(ports[0]);
    reply?.(job, ports[0]);
  });
  const get = vi.fn(async () => ({ postMessage }));
  const worker = { clients: { get } } as unknown as ServiceWorkerGlobalScope;
  const controller = new AbortController();
  const evaluate = requestEvaluator(worker, "requesting-page", "/api", controller.signal);
  return { evaluate, get, postMessage, controller, worker };
}

it("binds concurrent jobs to distinct private ports, IDs and copied identities", async () => {
  const jobs: { id: string; user: typeof user; port: MessagePort }[] = [];
  const { evaluate, get, postMessage } = bridge((job, port) => {
    jobs.push({ ...job, port });
  });
  const alice = evaluate("source-1", "abac", user, "database-1");
  const noah = evaluate("source-2", "abac", { ...user, id: "noah" }, "database-2");
  await vi.waitFor(() => expect(jobs).toHaveLength(2));
  expect(jobs[0].id).not.toBe(jobs[1].id);
  expect(postMessage.mock.calls[0][0]).toMatchObject({ cacheKey: "database-1" });
  expect(postMessage.mock.calls[1][0]).toMatchObject({ cacheKey: "database-2" });
  expect(jobs[0].user).not.toBe(user);
  expect(jobs[1].user.id).toBe("noah");
  expect(get).toHaveBeenCalledWith("requesting-page");
  jobs[1].port.postMessage({ id: jobs[1].id, rules: [] });
  jobs[0].port.postMessage({ id: jobs[0].id, rules });
  expect((await alice).can("read", "Project")).toBe(true);
  expect((await noah).can("read", "Project")).toBe(false);
});

it("rejects mismatched IDs and revalidates purported worker rules", async () => {
  const mismatch = bridge((job, port) => port.postMessage({ id: `${job.id}-wrong`, rules }));
  await expect(mismatch.evaluate("source", "abac", user)).rejects.toMatchObject({ code: "worker_unavailable" });
  const invalid = bridge((job, port) => port.postMessage({ id: job.id, rules: [{ ...rules[0], fields: ["name"] }] }));
  await expect(invalid.evaluate("source", "abac", user)).rejects.toMatchObject({ code: "invalid_rules" });
});

it("fails missing clients and cancellation without leaving timers", async () => {
  vi.useFakeTimers();
  const missing = bridge();
  missing.get.mockResolvedValue(undefined as never);
  await expect(missing.evaluate("source", "abac", user)).rejects.toMatchObject({ code: "worker_unavailable" });
  const cancelled = bridge();
  const result = cancelled.evaluate("source", "abac", user);
  const failed = expect(result).rejects.toMatchObject({ code: "worker_unavailable" });
  cancelled.controller.abort();
  await failed;
  expect(vi.getTimerCount()).toBe(0);
});

it("times out, ignores late replies and allows the next evaluation", async () => {
  vi.useFakeTimers();
  let job: { id: string; port: MessagePort } | undefined;
  const instance = bridge((data, port) => {
    job = { id: data.id, port };
  });
  const pending = instance.evaluate("loop", "abac", user);
  const failed = expect(pending).rejects.toMatchObject({ code: "evaluation_timeout" });
  await vi.advanceTimersByTimeAsync(2000);
  await failed;
  expect(vi.getTimerCount()).toBe(0);
  job?.port.postMessage({ id: job.id, rules });
  vi.useRealTimers();
  const recovered = bridge((job, port) => port.postMessage({ id: job.id, rules }));
  expect((await recovered.evaluate("valid", "abac", user)).rules).toEqual(rules);
});

it("cancels a job when its requesting client disappears", async () => {
  vi.useFakeTimers();
  const instance = bridge();
  const pending = instance.evaluate("source", "abac", user);
  const failed = expect(pending).rejects.toMatchObject({ code: "worker_unavailable" });
  await Promise.resolve();
  instance.get.mockResolvedValue(undefined as never);
  await vi.advanceTimersByTimeAsync(100);
  await failed;
  expect(vi.getTimerCount()).toBe(0);
});

it("rejects a reply past the wall-clock deadline even before the timeout callback runs", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  const instance = bridge((job, port) => {
    now.mockReturnValue(2001);
    port.postMessage({ id: job.id, rules });
  });
  try {
    await expect(instance.evaluate("source", "abac", user))
      .rejects.toMatchObject({ code: "evaluation_timeout" });
  }
  finally {
    now.mockRestore();
  }
});
