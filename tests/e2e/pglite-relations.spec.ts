import { expect } from "@playwright/test";
import { Ensure, equals, includes } from "@serenity-js/assertions";
import { test } from "./screenplay/test.ts";
import { apiRequest } from "./screenplay/api.ts";
import { stopServiceWorker } from "./screenplay/browser.ts";
import { playground } from "./screenplay/playground.serenity.ts";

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

test("preserves committed records when the service worker restarts", async ({ actor }) => {
  await actor.attemptsTo(playground.open());
  const entitySchemaResponse = await actor.answer(apiRequest("/entity-schema"));
  expect(entitySchemaResponse.status).toBe(200);
  const { sql, seeds: storedSeeds } = JSON.parse(entitySchemaResponse.text);
  const seeds = JSON.parse(storedSeeds);
  seeds.workspaces.push({ id: "persistence-test", name: "Persisted", tenantId: "tenant-1" });
  const response = await actor.answer(apiRequest("/entity-schema", "PUT", { sql, seeds }));
  expect(response.status, response.text).toBe(200);
  await actor.attemptsTo(stopServiceWorker());
  await actor.attemptsTo(playground.open());
  const recovered = await actor.answer(apiRequest("/database"));
  expect(recovered.status).toBe(200);
  expect(recovered.text).toContain("Persisted");
});
