import { expect, test } from "@playwright/test";

test("completion detail code uses TypeScript colors in both themes", async ({ page }) => {
  await page.addInitScript(() => {
    (
      globalThis as typeof globalThis & { MonacoEnvironment: { globalAPI: boolean } }
    ).MonacoEnvironment = { globalAPI: true };
  });
  await page.goto("/");
  const editor = page.locator("casl-playground casl-ability-editor");
  await editor.locator(".monaco-editor").waitFor();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const monaco = (
          globalThis as typeof globalThis & {
            monaco: typeof import("monaco-editor/editor/editor.api.js");
          }
        ).monaco;
        return monaco.editor.getModels()[0].getLanguageId();
      }))
    .toBe("typescript");

  await page.evaluate(() => {
    const monaco = (
      globalThis as typeof globalThis & {
        monaco: typeof import("monaco-editor/editor/editor.api.js");
      }
    ).monaco;
    monaco.languages.registerCompletionItemProvider("typescript", {
      provideCompletionItems(_model, position) {
        return {
          suggestions: [
            {
              label: "zzzzColorProbe",
              kind: monaco.languages.CompletionItemKind.Function,
              insertText: "zzzzColorProbe",
              range: new monaco.Range(position.lineNumber, 1, position.lineNumber, position.column),
              documentation: { value: "```typescript\nconst flag: boolean = true;\n```" },
            },
          ],
        };
      },
    });
  });
  await editor.evaluate((element) => {
    (element as HTMLElement & { value: string }).value = "zzzzColorPr";
  });
  await editor.locator(".monaco-editor").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Space");
  const hints = page.locator("body .casl-monaco-overflow .suggest-widget.visible");
  await expect(hints.locator(".monaco-list-row.focused")).toContainText("zzzzColorProbe");
  await page.keyboard.press("Control+Space");

  const colors = () =>
    page.locator("body .casl-monaco-overflow .monaco-tokenized-source").evaluate(element => ({
      keyword: getComputedStyle(element.querySelector(".mtk14")!).color,
      plain: getComputedStyle(element.querySelector(".mtk1")!).color,
    }));
  await expect.poll(colors).toEqual({ keyword: "rgb(112, 56, 164)", plain: "rgb(32, 40, 58)" });
  await page.locator("select[aria-label=\"Theme\"]").selectOption("dark");
  await expect.poll(colors).toEqual({ keyword: "rgb(197, 134, 192)", plain: "rgb(232, 236, 247)" });
});
