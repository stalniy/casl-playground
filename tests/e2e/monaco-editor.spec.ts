import {
  Ensure,
  containAtLeastOneItemThat,
  equals,
  includes,
  isLessThan,
  not,
} from "@serenity-js/assertions";
import { isEnabled, isVisible } from "@serenity-js/web";
import { test } from "./screenplay/test.ts";
import {
  answerNextConfirmation,
  blockAsset,
  exposeMonaco,
  restoreAsset,
} from "./screenplay/browser.ts";
import { abilityEditor as editor, schemaEditor } from "./screenplay/editors.serenity.ts";
import { playground } from "./screenplay/playground.serenity.ts";

test("the first records load before Monaco starts on desktop", async ({ actor }) => {
  await actor.attemptsTo(
    playground.recordReadyTime(),
    playground.open(),
    editor.ready(),
    Ensure.that(editor.loadTime(), not(isLessThan(playground.readyTime()))),
    Ensure.that(schemaEditor.mountedCount(), equals(0)),
    playground.showSchema(),
    Ensure.eventually(schemaEditor.mountedCount(), equals(1)),
    schemaEditor.reviewSeeds(),
    Ensure.eventually(schemaEditor.mountedCount(), equals(2)),
    Ensure.that(schemaEditor.visibleEditor("sql"), not(isVisible())),
    Ensure.that(schemaEditor.visibleEditor("json"), isVisible()),
    schemaEditor.backToSchema(),
    Ensure.that(schemaEditor.visibleEditor("json"), not(isVisible())),
    Ensure.that(schemaEditor.visibleEditor("sql"), isVisible()),
  );
});

test("compact mode waits for Settings to open before requesting Monaco", async ({ actor }) => {
  await actor.attemptsTo(playground.open("/embed.html"), playground.recordSettingsTime());
  await actor.attemptsTo(
    playground.showSettings(),
    editor.ready(),
    Ensure.that(editor.loadTime(), not(isLessThan(playground.settingsTime()))),
  );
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
  const draft = "export function defineAbility(user) { /* unsaved */ }";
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
    Ensure.eventually(editor.source(), includes("export function defineAbility(user: User)")),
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
    Ensure.that(editor.fallbackSource(), includes("export function defineAbility(user: User)")),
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
