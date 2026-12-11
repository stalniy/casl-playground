import { Ensure, equals, includes } from "@serenity-js/assertions";
import { test } from "./screenplay/test";
import { apiRequest } from "./screenplay/api";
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
