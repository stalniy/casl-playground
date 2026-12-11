import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { languages, Range } from "monaco-editor/editor/editor.api.js";
import { AbilityEditor } from "../../src/components/playground/ability-editor";
import { setupEditor } from "./setup-editor";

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
    [Symbol.dispose]() { provider.dispose(); },
    async showDetails() { await userEvent.keyboard("{Control>}{Space}{/Control}"); },
  };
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
  it("offers only allowed import packages", async () => {
    using setup = await setupEditor("ability", "import { } from '");
    await setup.showCompletions();
    await expect.poll(() => Array.from(document.querySelectorAll(
      ".casl-monaco-overflow .suggest-widget.visible .monaco-list-row .monaco-highlighted-label",
    ), row => row.textContent)).toEqual([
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
    using setup = await setupEditor("ability", prefix);
    await setup.showCompletions();
    await expect.poll(() => focused().textContent).toContain(path);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => setup.element.value).toBe(prefix.replace(/[^'"]*$/, path));
  });

  it("updates completion text, detail, icon and highlight colors with the theme", async () => {
    using setup = await setupEditor("ability", "console.a");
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
    using setup = await setupEditor("ability", "zzzzColorPr");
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
    using setup = await setupEditor("ability", "export function rulesFor(user: User) { return user.id; }");
    const line = setup.element.shadowRoot!.querySelector(".view-line")!;
    await page.elementLocator(line).getByText("user", { exact: true }).hover();
    await expect.poll(() => Array.from(document.querySelectorAll(
      ".casl-monaco-overflow .hover-row",
    ), row => row.textContent).join(" ")).toContain("user: User");
    await page.elementLocator(document.body).hover({ position: { x: 1, y: 1 } });
    await expect.poll(() => document.querySelector<HTMLElement>(
      ".casl-monaco-overflow .hover-row",
    )?.getClientRects().length ?? 0).toBe(0);
  });
});
