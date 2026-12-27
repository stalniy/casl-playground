import { expect } from "@playwright/test";
import { Ensure, equals, includes } from "@serenity-js/assertions";
import { test } from "./screenplay/test";
import { apiRequest } from "./screenplay/api";
import { stopServiceWorker } from "./screenplay/browser";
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

test("preserves committed records when the service worker restarts", async ({ actor }) => {
  await actor.attemptsTo(playground.open());
  const modelResponse = await actor.answer(apiRequest("/model"));
  expect(modelResponse.status).toBe(200);
  const { sql, seeds: storedSeeds } = JSON.parse(modelResponse.text);
  const seeds = JSON.parse(storedSeeds);
  seeds.workspaces.push({ id: "persistence-test", name: "Persisted", tenantId: "tenant-1" });
  const response = await actor.answer(apiRequest("/model", "PUT", { sql, seeds }));
  expect(response.status, response.text).toBe(200);
  const { sessionId } = JSON.parse(response.text);
  await actor.attemptsTo(playground.changeSession(sessionId));
  await actor.attemptsTo(Ensure.eventually(playground.sessionName(), equals(sessionId)));
  await actor.attemptsTo(stopServiceWorker());
  await actor.attemptsTo(playground.open());
  const recovered = await actor.answer(apiRequest("/database"));
  expect(await actor.answer(playground.sessionName())).toBe(sessionId);
  expect(recovered.status).toBe(200);
  expect(recovered.text).toContain("Persisted");
});
