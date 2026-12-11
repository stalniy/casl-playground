import { Ensure, equals, includes } from "@serenity-js/assertions";
import { test } from "./screenplay/test";
import { exposeMonaco } from "./screenplay/browser";
import { abilityEditor as editor } from "./screenplay/editors.serenity";
import { playground } from "./screenplay/playground.serenity";

test("completion detail code uses TypeScript colors in both themes", async ({ actor }) => {
  await actor.attemptsTo(
    exposeMonaco(),
    playground.open(),
    editor.ready(),
    editor.registerColorProbe(),
    editor.setSource("zzzzColorPr"),
    editor.showCompletions(),
    Ensure.that(editor.focusedCompletion(), includes("zzzzColorProbe")),
    editor.showCompletionDetails(),
    Ensure.eventually(
      editor.documentationColors(),
      equals({
        keyword: "rgb(112, 56, 164)",
        plain: "rgb(32, 40, 58)",
      }),
    ),
    playground.chooseTheme("dark"),
    Ensure.eventually(
      editor.documentationColors(),
      equals({
        keyword: "rgb(197, 134, 192)",
        plain: "rgb(232, 236, 247)",
      }),
    ),
  );
});
