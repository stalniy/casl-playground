import { expect } from "@playwright/test";
import { Ensure, containAtLeastOneItemThat, equals, includes, not } from "@serenity-js/assertions";
import { isEnabled, isVisible } from "@serenity-js/web";
import { test } from "./screenplay/test";
import {
  answerNextConfirmation,
  blockAsset,
  exposeMonaco,
  restoreAsset,
} from "./screenplay/browser";
import { abilityEditor as editor } from "./screenplay/editors.serenity";
import { playground } from "./screenplay/playground.serenity";

test("the first records load before Monaco starts on desktop", async ({ actor, page }) => {
  await page.addInitScript(() => {
    window.addEventListener("casl-ready", () => performance.mark("playground-ready"), { once: true });
  });
  await actor.attemptsTo(playground.open(), editor.ready());
  const timing = await page.evaluate(() => ({
    ready: performance.getEntriesByName("playground-ready")[0].startTime,
    monaco: performance.getEntriesByType("resource")
      .find(entry => /\/assets\/monaco-setup-.*\.js$/.test(entry.name))!.startTime,
  }));
  expect(timing.monaco).toBeGreaterThanOrEqual(timing.ready);
  await expect(page.locator("casl-schema-editor .monaco-editor")).toHaveCount(0);
  await actor.attemptsTo(playground.showSchema());
  await expect(page.locator("casl-schema-editor .monaco-editor")).toHaveCount(2);
});

test("compact mode waits for Settings to open before requesting Monaco", async ({ actor, page }) => {
  await actor.attemptsTo(playground.open("/embed.html"));
  const settings = await page.evaluate(() => performance.mark("open-settings").startTime);
  await actor.attemptsTo(playground.showSettings(), editor.ready());
  const monaco = await page.evaluate(() => performance.getEntriesByType("resource")
    .find(entry => /\/assets\/monaco-setup-.*\.js$/.test(entry.name))!.startTime);
  expect(monaco).toBeGreaterThanOrEqual(settings);
});

test("editor accepts typing while TypeScript worker loading fails", async ({ actor }) => {
  await actor.attemptsTo(
    blockAsset("**/assets/ts.worker-*.js"),
    playground.open(),
    editor.ready(),
  );
  const initialSource = await actor.answer(editor.source());
  await actor.attemptsTo(
    editor.type("x"),
    Ensure.eventually(
      editor.source().as(source => source.length),
      equals(initialSource.length + 1),
    ),
    Ensure.that(editor.saveAction(), isVisible()),
    Ensure.that(editor.saveAction(), not(isEnabled())),
  );
});

test("completion hints escape panel overflow", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    editor.setSource("console.a"),
    editor.showCompletions(),
    Ensure.that(editor.completionsFitViewport(), equals(true)),
    Ensure.that(editor.source(), equals("console.a")),
  );
});

test("draft survives identity changes and needs confirmation before a scenario change", async ({ actor }) => {
  const draft = "export function rulesFor(user) { /* unsaved */ }";
  await actor.attemptsTo(
    playground.open(),
    editor.setSource(draft, true),
    playground.chooseAnotherIdentity(),
    Ensure.eventually(editor.source(), equals(draft)),
  );
  const initialSession = await actor.answer(playground.sessionName());
  await actor.attemptsTo(
    answerNextConfirmation(false),
    playground.changeSession("another-session"),
    Ensure.eventually(playground.sessionName(), equals(initialSession)),
    Ensure.that(editor.source(), equals(draft)),
    answerNextConfirmation(false),
    playground.chooseScenario("rbac"),
    Ensure.eventually(playground.scenario(), equals("abac")),
    Ensure.eventually(playground.selectedScenario(), equals("abac")),
    Ensure.that(editor.source(), equals(draft)),
    answerNextConfirmation(true),
    playground.chooseScenario("rbac"),
    Ensure.eventually(playground.scenario(), equals("rbac")),
    Ensure.eventually(editor.source(), includes("export function rulesFor(user: User)")),
    Ensure.that(editor.source(), not(equals(draft))),
  );
});

test("editor load failure leaves the applied source readable and can recover", async ({ actor }) => {
  const editorAsset = "**/assets/monaco-setup-*.js";
  await actor.attemptsTo(
    blockAsset(editorAsset),
    playground.open(),
    editor.reviewLoadFailure(),
    Ensure.that(editor.retryAction(), isVisible()),
    Ensure.that(editor.fallbackSource(), includes("export function rulesFor(user: User)")),
    restoreAsset(editorAsset),
    editor.retry(),
  );
});

test("TypeScript worker reports semantic diagnostics", async ({ actor }) => {
  await actor.attemptsTo(
    exposeMonaco(),
    playground.open(),
    editor.setSource("const x: string = 1;"),
    Ensure.eventually(
      editor.diagnostics(),
      containAtLeastOneItemThat(
        includes("Type 'number' is not assignable to type 'string'"),
      ),
    ),
  );
});

test("editor resolves the installed @casl/ability types", async ({ actor }) => {
  await actor.attemptsTo(
    exposeMonaco(),
    playground.open(),
    editor.setSource("import { AbilityBuilder } from '@casl/ability';\nnew AbilityBuilder(123);"),
    Ensure.eventually(
      editor.diagnostics(),
      containAtLeastOneItemThat(
        includes("Argument of type 'number'"),
      ),
    ),
  );
});
