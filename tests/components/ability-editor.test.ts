import { html } from "lit";
import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { languages, Range, type editor } from "monaco-editor/editor/editor.api.js";
import { AbilityEditor } from "../../src/ui/playground/ability-editor.ts";
import { setupEditor } from "./setup-editor.ts";
import { getTypeScriptWorker } from "monaco-editor/languages/features/typescript/register.js";
import type { ColumnType, EntityTypeMetadata } from "../../src/app/domain.ts";

const entity = (
  name: string,
  table: string,
  columns: [string, ColumnType][],
): EntityTypeMetadata => ({
  name,
  table,
  key: ["id"],
  foreignKeys: [],
  columns: columns.map(([name, type]) => ({
    name,
    type,
    notNull: true,
    primaryKey: 0,
    defaultValue: null,
  })),
});
const entities = [
  entity("User", "users", [["id", { kind: "text" }], ["role", { kind: "enum", values: ["viewer", "admin"] }]]),
  entity("Project", "projects", [["id", { kind: "text" }], ["title", { kind: "text" }], ["budget", { kind: "integer", bits: 32 }]]),
];

async function diagnostics(model: editor.ITextModel) {
  const worker = await (await getTypeScriptWorker())(model.uri);
  return (await worker.getSemanticDiagnostics(model.uri.toString()))
    .map(item => typeof item.messageText === "string" ? item.messageText : item.messageText.messageText);
}

const focused = () => document.querySelector<HTMLElement>(
  ".casl-monaco-overflow .suggest-widget.visible .monaco-list-row.focused",
)!;
const color = (element: Element, selector: string) =>
  getComputedStyle(element.querySelector(selector)!).color;

function completionColors() {
  const row = focused();
  return {
    text: color(row, ".monaco-highlighted-label"),
    detail: color(row, ".details-label"),
    icon: color(row, ".suggest-icon"),
    highlight: color(row, ".monaco-highlighted-label .highlight"),
    plain: color(row.closest(".suggest-widget")!, ".monaco-list"),
  };
}

describe(AbilityEditor.name, () => {
  it("checks fields, values, subjects and actions using the generated ability", async () => {
    using setup = await setupAbilityEditor(`
import { AbilityBuilder, createMongoAbility } from '@casl/ability';
import type { AppAbility, User } from './schema';
const { can } = new AbilityBuilder<AppAbility>(createMongoAbility);
can('read', 'Project', { title: 'Hello', budget: { $gt: 10 } });
can('read', 'User', { role: 'admin' });
const id: User['id'] = 'alice';
`, entities);
    await expect.poll(() => diagnostics(setup.model)).toEqual([]);
    for (const rule of [
      "can('read', 'Project', { typo: 'Hello' });",
      "can('read', 'Project', { budget: 'expensive' });",
      "can('read', 'User', { role: 'unknown' });",
      "can('publish', 'Project');",
      "can('read', 'Missing');",
    ]) {
      setup.element.value += `\n${rule}`;
      await setup.element.updateComplete;
      await expect.poll(async () => (await diagnostics(setup.model)).length).toBeGreaterThan(0);
      setup.element.value = setup.element.value.slice(0, -rule.length - 1);
      await setup.element.updateComplete;
      await expect.poll(() => diagnostics(setup.model)).toEqual([]);
    }
  });

  it("refreshes types after schema changes and isolates editor schemas", async () => {
    const source = `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
import type { AppAbility } from './schema';
const { can } = new AbilityBuilder<AppAbility>(createMongoAbility);
can('read', 'Project', { title: 'Hello' });`;
    using first = await setupAbilityEditor(source, entities);
    using second = await setupAbilityEditor(source, entities);
    await expect.poll(() => diagnostics(first.model)).toEqual([]);
    await expect.poll(() => diagnostics(second.model)).toEqual([]);
    const firstEditor = first.element as AbilityEditor;
    firstEditor.rootEntityTypes = [entities[0]];
    await firstEditor.updateComplete;
    await expect.poll(async () => (await diagnostics(first.model)).length).toBeGreaterThan(0);
    await expect.poll(() => diagnostics(second.model)).toEqual([]);
    firstEditor.entities = [
      entities[0],
      entity("Project", "projects", [["id", { kind: "text" }], ["name", { kind: "text" }]]),
    ];
    firstEditor.rootEntityTypes = firstEditor.entities;
    await first.element.updateComplete;
    await expect.poll(async () => (await diagnostics(first.model)).length).toBeGreaterThan(0);
    await expect.poll(() => diagnostics(second.model)).toEqual([]);
    first.element.value = source.replace("title:", "name:");
    await first.element.updateComplete;
    await expect.poll(() => diagnostics(first.model)).toEqual([]);
  });

  it("offers only allowed import packages", async () => {
    using setup = await setupAbilityEditor("import { } from '");
    await setup.showCompletions();
    await expect.poll(() => Array.from(document.querySelectorAll(
      ".casl-monaco-overflow .suggest-widget.visible .monaco-list-row .monaco-highlighted-label",
    ), row => row.textContent)).toEqual([
      "./schema.ts",
      "@casl/ability",
      "@ucast/core",
      "@ucast/js",
      "@ucast/mongo",
      "@ucast/mongo2js",
    ]);
  });

  it.each([
    ["import { Ability } from '@casl/ab", "@casl/ability"],
    ["import { FieldCondition } from \"@ucast/co", "@ucast/core"],
    ["import { interpret } from '@ucast/j", "@ucast/js"],
    ["import {\n  MongoQueryParser\n} from '@ucast/mongo", "@ucast/mongo"],
    ["import { guard } from '@ucast/mongo2", "@ucast/mongo2js"],
  ])("completes %s with %s", async (prefix, path) => {
    using setup = await setupAbilityEditor(prefix);
    await setup.showCompletions();
    await expect.poll(() => focused().textContent).toContain(path);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => setup.element.value).toBe(prefix.replace(/[^'"]*$/, path));
  });

  it("updates completion text, detail, icon and highlight colors with the theme", async () => {
    using setup = await setupAbilityEditor("console.a");
    await setup.showCompletions();
    await expect.poll(completionColors).toEqual({
      text: "rgb(32, 40, 58)",
      detail: "rgb(32, 40, 58)",
      icon: "rgb(0, 109, 114)",
      highlight: "rgb(0, 109, 114)",
      plain: "rgb(32, 40, 58)",
    });
    setup.element.theme = "dark";
    await expect.poll(completionColors).toEqual({
      text: "rgb(232, 236, 247)",
      detail: "rgb(232, 236, 247)",
      icon: "rgb(130, 219, 213)",
      highlight: "rgb(130, 219, 213)",
      plain: "rgb(232, 236, 247)",
    });
    expect(setup.element.value).toBe("console.a");
  });

  it("uses TypeScript colors in completion documentation in both themes", async () => {
    using setup = await setupAbilityEditor("zzzzColorPr");
    using completion = setupColorCompletion();
    await setup.showCompletions();
    await expect.poll(() => focused().textContent).toContain("zzzzColorProbe");
    await completion.showDetails();
    await expect.poll(() => document.querySelector(
      ".casl-monaco-overflow .monaco-tokenized-source",
    )).not.toBeNull();
    const colors = () => {
      const element = document.querySelector(".casl-monaco-overflow .monaco-tokenized-source")!;
      return { keyword: color(element, ".mtk14"), plain: color(element, ".mtk1") };
    };
    await expect.poll(colors).toEqual({
      keyword: "rgb(112, 56, 164)",
      plain: "rgb(32, 40, 58)",
    });
    setup.element.theme = "dark";
    await expect.poll(colors).toEqual({
      keyword: "rgb(197, 134, 192)",
      plain: "rgb(232, 236, 247)",
    });
  });

  it("shows the User parameter type on hover and hides it when the pointer leaves", async () => {
    using setup = await setupAbilityEditor("import type { User } from './schema';\nexport function defineAbility(user: User) { return user.id; }", entities);
    const line = setup.element.shadowRoot!.querySelectorAll(".view-line")[1];
    await page.elementLocator(line).getByText("user", { exact: true }).hover();
    await expect.poll(() => Array.from(document.querySelectorAll(
      ".casl-monaco-overflow .hover-row",
    ), row => row.textContent).join(" ")).toContain("role: \"viewer\" | \"admin\"");
    await page.elementLocator(document.body).hover({ position: { x: 1, y: 1 } });
    await expect.poll(() => document.querySelector<HTMLElement>(
      ".casl-monaco-overflow .hover-row",
    )?.getClientRects().length ?? 0).toBe(0);
  });
});

function setupColorCompletion() {
  const provider = languages.registerCompletionItemProvider("typescript", {
    provideCompletionItems(_model, position) {
      return {
        suggestions: [{
          label: "zzzzColorProbe",
          kind: languages.CompletionItemKind.Function,
          insertText: "zzzzColorProbe",
          range: new Range(position.lineNumber, 1, position.lineNumber, position.column),
          documentation: { value: "```typescript\nconst flag: boolean = true;\n```" },
        }],
      };
    },
  });
  return {
    [Symbol.dispose]() {
      provider.dispose();
    },
    async showDetails() {
      await userEvent.keyboard("{Control>}{Space}{/Control}");
    },
  };
}

function setupAbilityEditor(value: string, entities: EntityTypeMetadata[] = []) {
  return setupEditor(html`<casl-ability-editor
      .value=${value}
      .entities=${entities}
      .rootEntityTypes=${entities}
      theme="light"
    ></casl-ability-editor>`, "casl-ability-editor", "typescript");
}
