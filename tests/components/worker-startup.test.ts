import { expect, it } from "vitest";

it("starts the playground Service Worker in Vite development mode", async () => {
  const scope = `/playground-worker-test-${crypto.randomUUID()}/`;
  const registration = await navigator.serviceWorker.register("/src/runtime/worker.ts", {
    scope,
    type: "module",
    updateViaCache: "none",
  });
  try {
    await expect.poll(() => registration.active?.state, { timeout: 15_000 }).toBe("activated");
    await registration.update();
  }
  finally {
    await registration.unregister();
  }
});
