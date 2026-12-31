import { equals, includes } from "@serenity-js/assertions";
import { Duration, Interaction, Task, Wait } from "@serenity-js/core";
import {
  By,
  Click,
  ExecuteScript,
  PageElement,
  PageElements,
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
  private feedback = (message: string) =>
    PageElement.located(By.cssContainingText(".policy-feedback", message));

  private hints = () => PageElement.located(
    By.css("body .casl-monaco-overflow .suggest-widget.visible"),
  ).describedAs("completion suggestions");

  ready = () => Wait.until(this.surface(), isVisible());
  source = () => elementState(
    "ability source",
    this.root(),
    element => (element as HTMLElement & { value: string }).value,
  );

  loadTime = () => browserState("Monaco module request time", () =>
    performance.getEntriesByType("resource")
      .find(entry => /\/assets\/monaco-setup-.*\.js$/.test(entry.name))!.startTime);

  diagnostics = () => browserState("TypeScript diagnostics", scripts.diagnosticMessages);
  fallbackSource = () => Text.of(this.root().element(By.css("pre")));
  retryAction = () => this.root().element(By.role("button", { name: "Retry editor" }));
  saveAction = () => PageElement.located(By.role("button", { name: "Save & apply" }));

  save = () => Task.where(
    "#actor saves and applies the ability",
    Click.on(this.saveAction()),
    Scroll.to(this.feedback("Ability applied to the UI, API, and PostgreSQL.")),
    Wait.until(this.feedback("Ability applied to the UI, API, and PostgreSQL."), isVisible()),
  );

  restoreDefault = () => Task.where(
    "#actor restores the default ability",
    Click.on(PageElement.located(By.role("button", { name: "Restore default", exact: true }))),
    Click.on(PageElement.located(By.role("dialog"))
      .element(By.role("button", { name: "Restore default", exact: true }))),
    Scroll.to(this.feedback("Default ability restored.")),
    Wait.until(this.feedback("Default ability restored."), isVisible()),
  );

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
}

export class SchemaEditor {
  mountedCount = () => PageElements.located(By.css("casl-schema-editor .monaco-editor")).count();

  reviewSeeds = () => Click.on(
    PageElement.located(By.css("casl-schema-seeds .editor-tools"))
      .element(By.role("button", { name: "Review seeds", exact: true })),
  );

  backToSchema = () => Click.on(PageElement.located(By.role("button", { name: "Back to schema", exact: true })));

  private document = (language: "sql" | "json") => PageElement.located(
    By.css(`casl-schema-editor[language=${language}]`),
  );

  source = (language: "sql" | "json") => elementState(
    `${language} draft`,
    this.document(language),
    element => (element as EditorElement).value,
  );

  visibleEditor = (language: "sql" | "json") => this.document(language).element(By.css(".monaco-editor"));

  setSchemaAndSeeds = (sql: string, seeds: unknown) => Task.where(
    "#actor edits SQL and seeds",
    this.setSource("sql", sql),
    Click.on(PageElement.located(By.css("casl-schema-seeds .schema-actions"))
      .element(By.role("button", { name: "Review seeds", exact: true }))),
    this.setSource("json", JSON.stringify(seeds, null, 2)),
  );

  private setSource = (language: "sql" | "json", source: string) => ExecuteScript.sync(
    (element: EditorElement, value: string) => {
      element.dispatchEvent(new CustomEvent("schema-input", { detail: value, bubbles: true }));
    },
  ).withArguments(this.document(language), source);

  apply = (entity: string) => Task.where(
    "#actor applies the schema and seeds",
    Click.on(PageElement.located(By.role("button", { name: "Apply schema and seeds" }))),
    Wait.upTo(Duration.ofSeconds(15)).until(Text.of(PageElement.located(By.css(".dynamic-nav"))), includes(entity)),
  );
}

export const abilityEditor = new AbilityEditor();
export const schemaEditor = new SchemaEditor();
