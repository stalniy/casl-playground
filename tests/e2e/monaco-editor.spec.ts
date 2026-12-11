import { Ensure, containAtLeastOneItemThat, equals, includes, not } from "@serenity-js/assertions";
import { isVisible } from "@serenity-js/web";
import { test } from "./screenplay/test";
import {
  answerNextConfirmation,
  blockAsset,
  exposeMonaco,
  restoreAsset,
} from "./screenplay/browser";
import { abilityEditor as editor } from "./screenplay/editors.serenity";
import { playground } from "./screenplay/playground.serenity";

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
  );
});

test("completion hints escape panel overflow and follow the theme", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    editor.setSource("console.a"),
    editor.showCompletions(),
    Ensure.that(editor.completionsFitViewport(), equals(true)),
    Ensure.that(editor.completionColor(), equals("rgb(32, 40, 58)")),
    Ensure.that(
      editor.selectedColors(),
      equals({
        text: "rgb(32, 40, 58)",
        detail: "rgb(32, 40, 58)",
        icon: "rgb(0, 109, 114)",
      }),
    ),
    Ensure.that(editor.highlightColor(), equals("rgb(0, 109, 114)")),
    playground.chooseTheme("dark"),
    Ensure.eventually(editor.completionColor(), equals("rgb(232, 236, 247)")),
    Ensure.eventually(
      editor.selectedColors(),
      equals({
        text: "rgb(232, 236, 247)",
        detail: "rgb(232, 236, 247)",
        icon: "rgb(130, 219, 213)",
      }),
    ),
    Ensure.eventually(editor.highlightColor(), equals("rgb(130, 219, 213)")),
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

test("import path completion offers the allowed packages", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    editor.setSource("import { } from '"),
    editor.showCompletions(),
    Ensure.eventually(editor.completionLabels(), equals([
      "@casl/ability",
      "@ucast/core",
      "@ucast/js",
      "@ucast/mongo",
      "@ucast/mongo2js",
    ])),
  );
});

for (const [prefix, path] of [
  ["import { Ability } from '@casl/ab", "@casl/ability"],
  ["import { FieldCondition } from \"@ucast/co", "@ucast/core"],
  ["import { interpret } from '@ucast/j", "@ucast/js"],
  ["import {\n  MongoQueryParser\n} from '@ucast/mongo", "@ucast/mongo"],
  ["import { guard } from '@ucast/mongo2", "@ucast/mongo2js"],
]) {
  test(`import path completion inserts ${path}`, async ({ actor }) => {
    await actor.attemptsTo(
      playground.open(),
      editor.setSource(prefix),
      editor.showCompletions(),
      Ensure.eventually(editor.focusedCompletion(), includes(path)),
      editor.acceptCompletion(),
      Ensure.eventually(editor.source(), equals(prefix.replace(/[^'"]*$/, path))),
    );
  });
}

test("symbol hover shows the User type in ability definitions", async ({ actor }) => {
  await actor.attemptsTo(
    exposeMonaco(),
    playground.open(),
    editor.hoverUser(),
    Ensure.eventually(editor.hoverText(), includes("user: User")),
    editor.movePointerAway(),
    Ensure.eventually(editor.hover(), not(isVisible())),
  );
});
