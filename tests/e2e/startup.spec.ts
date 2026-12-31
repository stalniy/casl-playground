import { Ensure, equals, not } from "@serenity-js/assertions";
import { Duration } from "@serenity-js/core";
import { Navigate, isEnabled, isVisible } from "@serenity-js/web";
import { test } from "./screenplay/test.ts";
import { blockAsset } from "./screenplay/browser.ts";
import { delayStartup, failNextServiceWorkerRegistration, startup } from "./screenplay/startup.serenity.ts";

test("startup is visible before JavaScript loads and clears when the playground is ready", async ({ actor }) => {
  const delayed = delayStartup();
  try {
    await actor.attemptsTo(
      delayed.open(),
      Ensure.eventually(startup.status(), equals("Starting the browser runtime…")),
      Ensure.eventually(startup.playgroundInert(), equals(true)),
    );
  }
  finally {
    await actor.attemptsTo(delayed.release());
  }
  await actor.attemptsTo(
    Ensure.eventually(startup.screen(), not(isVisible())).timeoutAfter(Duration.ofSeconds(15)),
    Ensure.eventually(startup.playgroundInert(), equals(false)),
    Ensure.eventually(startup.resetAction(), isEnabled()),
  );
});

test("a runtime startup failure reveals retry without replaying the loading screen", async ({ actor }) => {
  await actor.attemptsTo(
    failNextServiceWorkerRegistration(),
    Navigate.to("/"),
    Ensure.eventually(startup.screen(), not(isVisible())),
    Ensure.eventually(startup.runtimeError("Service Worker registration failed"), isVisible()),
    startup.retry(),
    Ensure.eventually(startup.resetAction(), isEnabled()).timeoutAfter(Duration.ofSeconds(15)),
    Ensure.eventually(startup.screen(), not(isVisible())),
  );
});

test("a failed playground module shows a reload link", async ({ actor }) => {
  await actor.attemptsTo(
    blockAsset("**/casl-playground.js"),
    Navigate.to("/"),
    Ensure.eventually(startup.status(), equals("The playground could not load.")),
    Ensure.eventually(startup.reloadAction(), isVisible()),
  );
});
