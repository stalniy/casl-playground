import { test as base } from "@serenity-js/playwright-test";
import { InspectPlaygroundRequests, observePlaygroundRequests } from "./api.ts";

export const test = base.extend({
  actor: async ({ actor }, use) => {
    actor.whoCan(new InspectPlaygroundRequests());
    await actor.attemptsTo(observePlaygroundRequests());
    await use(actor);
  },
});
