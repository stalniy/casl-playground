import { Ensure, equals, includes } from "@serenity-js/assertions";
import { Duration, Wait } from "@serenity-js/core";
import { Page } from "@serenity-js/web";
import { test } from "./screenplay/test.ts";
import {
  addIndependentPlayground,
  embedWithHostWorker,
  hostHealthResponse,
  hostRouteResponse,
  moveFirstPlayground,
} from "./screenplay/embedding.ts";
import { Playground, playground } from "./screenplay/playground.serenity.ts";

test("embedded playgrounds keep independent sessions and themes", async ({ actor }) => {
  const first = new Playground("embed-example");
  const second = new Playground("second-embed");
  await actor.attemptsTo(
    first.open("/embed.html"),
    addIndependentPlayground(),
    Wait.upTo(Duration.ofSeconds(15)).until(second.records(), includes("Orbit Launch")),
    first.chooseTheme("light"),
    Ensure.that(first.theme(), equals("light")),
    Ensure.that(second.theme(), equals("dark")),
    moveFirstPlayground(),
    Ensure.eventually(first.records(), includes("Atlas API")),
  );
});

test("host worker retains host routes while serving playground requests", async ({ actor }) => {
  await actor.attemptsTo(
    embedWithHostWorker(),
    Wait.upTo(Duration.ofSeconds(15)).until(playground.records(), includes("Atlas API")),
    Ensure.that(hostRouteResponse(), equals("host worker response")),
    Ensure.that(hostHealthResponse(), includes("casl-playground")),
  );
});

test("subdirectory deployment shows generated records at a narrow viewport", async ({ actor }) => {
  await actor.attemptsTo(
    Page.current().setViewportSize({ width: 390, height: 844 }),
    playground.open("/nested/?scenario=abac"),
    playground.showSettings(),
    playground.showApplication(),
    Ensure.that(playground.records(), includes("Atlas API")),
  );
});
