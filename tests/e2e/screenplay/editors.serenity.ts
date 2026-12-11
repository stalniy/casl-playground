import { equals, includes } from "@serenity-js/assertions";
import { Interaction, Task, Wait } from "@serenity-js/core";
import {
  By,
  Click,
  ExecuteScript,
  LastScriptExecution,
  PageElement,
  Key,
  Press,
  Scroll,
  Text,
  isVisible,
} from "@serenity-js/web";
import { browserState, elementState, nativePage } from "./browser";
import * as scripts from "./editor-scripts";

type EditorElement = HTMLElement & { value: string };

export class AbilityEditor {
  private root = () => PageElement.located(By.css("casl-playground casl-ability-editor"))
    .describedAs("ability editor");

  private surface = () => this.root().element(By.css(".monaco-editor"));
  private hints = () => PageElement.located(
    By.css("body .casl-monaco-overflow .suggest-widget.visible"),
  ).describedAs("completion suggestions");

  ready = () => Wait.until(this.surface(), isVisible());
  source = () => elementState(
    "ability source",
    this.root(),
    element => (element as HTMLElement & { value: string }).value,
  );

  language = () => elementState("editor language", this.surface(), scripts.editorLanguage);
  diagnostics = () => browserState("TypeScript diagnostics", scripts.diagnosticMessages);
  fallbackSource = () => Text.of(this.root().element(By.css("pre")));
  retryAction = () => this.root().element(By.role("button", { name: "Retry editor" }));
  saveAction = () => PageElement.located(By.role("button", { name: "Save & apply" }));
  focusedCompletion = () => Text.of(this.hints().element(By.css(".monaco-list-row.focused")));
  completionLabels = () => elementState("completion labels", this.hints(), element =>
    Array.from(element.querySelectorAll(".monaco-list-row .monaco-highlighted-label"), row => row.textContent));

  acceptCompletion = () => Press.the(Key.Enter);
  completionColor = () => elementState("completion text color", this.hints(), scripts.completionColor);
  selectedColors = () => elementState("selected completion colors", this.hints(), scripts.selectedCompletionColors);

  highlightColor = () => elementState("completion highlight color", this.hints(), scripts.completionHighlightColor);

  documentationColors = () => elementState(
    "completion documentation colors",
    PageElement.located(By.css("body .casl-monaco-overflow .monaco-tokenized-source")),
    scripts.documentationColors,
  );

  hoverText = () => Text.of(PageElement.located(By.css("body .casl-monaco-overflow .hover-row")));
  hover = () => PageElement.located(By.css("body .casl-monaco-overflow .hover-row"));

  type = (text: string) => Task.where(
    `#actor types ${text} in the ability editor`,
    this.ready(),
    Click.on(this.surface()),
    Interaction.where("#actor inserts text at the cursor", async (actor) => {
      await (await nativePage(actor)).keyboard.insertText(text);
    }),
  );

  setSource = (source: string, draft = false) => Task.where(
    "#actor edits the ability source",
    this.ready(),
    ExecuteScript.sync((element: EditorElement, value: string, notify: boolean) => {
      element.value = value;
      if (notify) {
        element.dispatchEvent(new CustomEvent("ability-input", { detail: value, bubbles: true }));
      }
    }).withArguments(this.root(), source, draft),
    Wait.until(this.source(), equals(source)),
  );

  showCompletions = () => Task.where(
    "#actor requests completion suggestions",
    Click.on(this.surface()),
    Press.the(Key.Control, Key.End),
    Press.the(Key.Control, Key.Space),
    Wait.until(this.hints().elements(By.css(".monaco-list-row")).first(), isVisible()),
  );

  showCompletionDetails = () => Task.where(
    "#actor expands completion documentation",
    Press.the(Key.Control, Key.Space),
    Wait.until(PageElement.located(
      By.css("body .casl-monaco-overflow .monaco-tokenized-source"),
    ), isVisible()),
  );

  registerColorProbe = () => Task.where(
    "#actor installs a completion with TypeScript documentation",
    Wait.until(this.language(), equals("typescript")),
    ExecuteScript.sync(scripts.registerColorCompletion),
  );

  completionsFitViewport = () => elementState(
    "completion suggestions fit the viewport",
    this.hints(),
    (element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.x >= 0 && bounds.x + bounds.width <= window.innerWidth;
    },
  );

  reviewLoadFailure = () => Task.where(
    "#actor reviews the editor loading failure",
    Scroll.to(this.retryAction()),
    Wait.until(this.retryAction(), isVisible()),
  );

  retry = () => Task.where(
    "#actor retries loading the editor",
    Click.on(this.retryAction()),
    this.ready(),
  );

  hoverUser = () => Task.where(
    "#actor hovers over the user parameter",
    this.ready(),
    Wait.until(this.source(), includes("rulesFor(user: User)")),
    Wait.until(this.language(), equals("typescript")),
    ExecuteScript.sync(scripts.userSymbolPosition).withArguments(
      this.surface().elements(By.cssContainingText(".view-line", "user: User")).first(),
    ),
    Interaction.where("#actor moves the pointer over the user symbol", async (actor) => {
      const point = await actor.answer(LastScriptExecution.result<{ x: number; y: number }>());
      await (await nativePage(actor)).mouse.move(point.x, point.y);
    }),
    Wait.until(this.hover(), isVisible()),
  );

  movePointerAway = () => Interaction.where("#actor moves the pointer away from the editor", async (actor) => {
    await (await nativePage(actor)).mouse.move(0, 0);
  });
}

export class SchemaEditor {
  private root = () => PageElement.located(By.css("casl-schema-editor[language=sql]"))
    .describedAs("SQL editor");

  ready = () => Wait.until(this.root().element(By.css(".monaco-editor")), isVisible());
  source = () => elementState(
    "editable SQL source",
    this.root(),
    element => (element as HTMLElement & { value: string }).value,
  );

  probeProtection = () => Task.where(
    "#actor attempts protected and editable SQL changes",
    this.ready(),
    ExecuteScript.sync(scripts.probeProtectedSql),
  );

  editFirstLine = () => Task.where(
    "#actor edits the first line after the built-in users table",
    this.ready(),
    Wait.until(this.source(), includes("CREATE TABLE workspaces")),
    ExecuteScript.sync(scripts.editFirstSqlLine),
    Wait.until(this.source(), includes("-- first editable line")),
  );

  editProtectedLine = () => Task.where(
    "#actor attempts to type in the protected users table",
    ExecuteScript.sync(scripts.editProtectedSqlLine),
  );

  cursor = () => browserState("SQL cursor position", scripts.sqlCursor);

  setSchemaAndSeeds = (sql: string, seeds: unknown) => Task.where(
    "#actor edits SQL and seeds",
    ExecuteScript.sync((schema: string, records: unknown) => {
      const root = document.querySelector("casl-playground")!.shadowRoot!;
      const panel = root.querySelector("casl-schema-seeds")!.shadowRoot!;
      for (const [language, value] of [["sql", schema], ["json", JSON.stringify(records, null, 2)]]) {
        panel.querySelector(`casl-schema-editor[language=${language}]`)!
          .dispatchEvent(new CustomEvent("schema-input", { detail: value, bubbles: true }));
      }
    }).withArguments(sql, seeds),
  );

  apply = (entity: string) => Task.where(
    "#actor applies the schema and seeds",
    Click.on(PageElement.located(By.role("button", { name: "Apply schema and seeds" }))),
    Wait.until(Text.of(PageElement.located(By.css(".dynamic-nav"))), includes(entity)),
  );
}

export const abilityEditor = new AbilityEditor();
export const schemaEditor = new SchemaEditor();
