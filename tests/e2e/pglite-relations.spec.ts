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

test("updates snapshot revisions only on writes and preserves saved records", async ({ actor, page }) => {
  await actor.attemptsTo(playground.open());
  const headers = await actor.answer(sessionHeaders());
  const stored = () => page.evaluate(async (key) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("casl-playground");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<string>((resolve, reject) => {
      const tx = db.transaction("revisions");
      const revision = tx.objectStore("revisions").get(key);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(revision.result);
    });
    db.close();
    return result;
  }, `${headers["x-playground-session"]}/postgres-v2`);
  const initial = await stored();
  expect(initial).toEqual(expect.any(String));
  await actor.answer(apiRequest("/database"));
  expect(await stored()).toEqual(initial);
  const response = await page.evaluate(async (headers) => {
    const response = await fetch("/api/casl-playground/entities/workspaces", {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json", "x-playground-identity": "eli" },
      body: JSON.stringify({
        action: "create",
        data: { id: "revision-test", name: "Persisted", tenantId: "tenant-1" },
      }),
    });
    return { status: response.status, text: await response.text() };
  }, headers);
  expect(response.status, response.text).toBe(200);
  const changed = await stored();
  expect(changed).not.toBe(initial);
  await actor.attemptsTo(playground.open());
  const recovered = await actor.answer(apiRequest("/database"));
  expect(recovered.status).toBe(200);
  expect(recovered.text).toContain("Persisted");
  expect(await stored()).toEqual(changed);
});
