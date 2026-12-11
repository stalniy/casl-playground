import { expect } from "@playwright/test";
import { Ensure, equals, includes } from "@serenity-js/assertions";
import { test } from "./screenplay/test";
import { apiRequest, sessionHeaders } from "./screenplay/api";
import { playground } from "./screenplay/playground.serenity";

test("downloads the active PostgreSQL dump from the worker", async ({ actor }) => {
  await actor.attemptsTo(playground.open());
  const dump = await actor.answer(apiRequest("/database"));
  await actor.attemptsTo(
    Ensure.that(dump.status, equals(200)),
    Ensure.that(dump.type, includes("application/sql")),
    Ensure.that(dump.disposition, includes(".sql")),
    Ensure.that(dump.text, includes("CREATE TABLE public.projects")),
    Ensure.that(dump.text, includes("Atlas API")),
  );
});

test("migrates stored snapshots and updates revisions only on writes", async ({ actor, page }) => {
  await page.goto("/host/");
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("casl-playground", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("snapshots").put(new Uint8Array([1, 2, 3]), "legacy/postgres-v1/abac");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
  });
  await actor.attemptsTo(playground.open());
  const headers = await actor.answer(sessionHeaders());
  const stored = () => page.evaluate(async (key) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("casl-playground");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{
      revision: string;
      legacyRevision: string;
      legacy: number[];
    }>((resolve, reject) => {
      const tx = db.transaction(["snapshots", "revisions"]);
      const revision = tx.objectStore("revisions").get(key);
      const legacyRevision = tx.objectStore("revisions").get("legacy/postgres-v1/abac");
      const legacy = tx.objectStore("snapshots").get("legacy/postgres-v1/abac");
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve({
        revision: revision.result,
        legacyRevision: legacyRevision.result,
        legacy: Array.from(legacy.result as Uint8Array),
      });
    });
    db.close();
    return result;
  }, `${headers["x-playground-session"]}/postgres-v1/${headers["x-playground-scenario"]}`);
  const initial = await stored();
  expect(initial.revision).toEqual(expect.any(String));
  expect(initial.legacyRevision).toEqual(expect.any(String));
  expect(initial.legacy).toEqual([1, 2, 3]);
  await actor.answer(apiRequest("/database"));
  expect(await stored()).toEqual(initial);
  const response = await page.evaluate(async (headers) => {
    const response = await fetch("/api/casl-playground/entities/workspaces", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", "x-playground-identity": "eli" },
      body: JSON.stringify({ id: "revision-test", name: "Persisted", tenantId: "tenant-1" }),
    });
    return { status: response.status, text: await response.text() };
  }, headers);
  expect(response.status, response.text).toBe(201);
  const changed = await stored();
  expect(changed.revision).not.toBe(initial.revision);
  expect(changed.legacyRevision).toBe(initial.legacyRevision);
  await actor.attemptsTo(playground.open());
  const recovered = await actor.answer(apiRequest("/database"));
  expect(recovered.status).toBe(200);
  expect(recovered.text).toContain("Persisted");
  expect(await stored()).toEqual(changed);
});
