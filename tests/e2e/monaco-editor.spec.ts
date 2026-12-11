import { expect, test } from "@playwright/test";

test("editor accepts typing while TypeScript worker loading fails", async ({ page }) => {
  await page.route("**/assets/ts.worker-*.js", route => route.abort());
  await page.goto("/");
  const editor = page.locator("casl-playground casl-ability-editor");
  const surface = editor.locator(".monaco-editor");
  await surface.waitFor();
  const before = await editor.evaluate(
    element => (element as HTMLElement & { value: string }).value,
  );
  await surface.click();
  await page.keyboard.insertText("x");
  await expect
    .poll(() =>
      editor.evaluate(element => (element as HTMLElement & { value: string }).value.length))
    .toBe(before.length + 1);
  await expect(page.getByRole("button", { name: "Save & apply" })).toBeVisible();
});

test("completion hints escape panel overflow and follow the theme", async ({ page }) => {
  await page.goto("/");
  const editor = page.locator("casl-playground casl-ability-editor");
  const surface = editor.locator(".monaco-editor");
  await surface.waitFor();
  await editor.evaluate((element) => {
    (element as HTMLElement & { value: string }).value = "console.a";
  });
  await surface.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Space");
  const hints = page.locator("body .casl-monaco-overflow .suggest-widget.visible");
  await expect(hints.locator(".monaco-list-row").first()).toBeVisible();
  const bounds = await hints.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const color = () =>
    hints.evaluate(element => getComputedStyle(element.querySelector(".monaco-list")!).color);
  const selectedColors = () =>
    hints.evaluate((element) => {
      const row = element.querySelector<HTMLElement>(".monaco-list-row.focused")!;
      return {
        text: getComputedStyle(row.querySelector(".monaco-highlighted-label")!).color,
        detail: getComputedStyle(row.querySelector(".details-label")!).color,
        icon: getComputedStyle(row.querySelector(".suggest-icon")!).color,
      };
    });
  const highlightColor = () =>
    hints.evaluate(
      element =>
        getComputedStyle(
          element.querySelector(".monaco-list-row.focused .monaco-highlighted-label .highlight")!,
        ).color,
    );
  expect(await color()).toBe("rgb(32, 40, 58)");
  expect(await selectedColors()).toEqual({
    text: "rgb(32, 40, 58)",
    detail: "rgb(32, 40, 58)",
    icon: "rgb(0, 109, 114)",
  });
  expect(await highlightColor()).toBe("rgb(0, 109, 114)");
  await page.locator("select[aria-label=\"Theme\"]").selectOption("dark");
  await expect.poll(color).toBe("rgb(232, 236, 247)");
  await expect
    .poll(selectedColors)
    .toEqual({
      text: "rgb(232, 236, 247)",
      detail: "rgb(232, 236, 247)",
      icon: "rgb(130, 219, 213)",
    });
  await expect.poll(highlightColor).toBe("rgb(130, 219, 213)");
  await expect
    .poll(() => editor.evaluate(element => (element as HTMLElement & { value: string }).value))
    .toBe("console.a");
});

test("draft survives identity changes and needs confirmation before a scenario change", async ({
  page,
}) => {
  await page.goto("/");
  const playground = page.locator("casl-playground");
  const editor = playground.locator("casl-ability-editor");
  await editor.locator(".monaco-editor").waitFor();
  const draft = "export function rulesFor(user) { /* unsaved */ }";
  await editor.evaluate((element, source) => {
    (element as HTMLElement & { value: string }).value = source;
    element.dispatchEvent(new CustomEvent("ability-input", { detail: source, bubbles: true }));
  }, draft);
  await page.locator("select[aria-label=\"Current user\"]").selectOption({ index: 1 });
  await expect
    .poll(() => editor.evaluate(element => (element as HTMLElement & { value: string }).value))
    .toBe(draft);

  const initialSession = await playground.evaluate(
    element => (element as HTMLElement & { session?: string }).session,
  );
  page.once("dialog", dialog => dialog.dismiss());
  await playground.evaluate((element) => {
    (element as HTMLElement & { session?: string }).session = "another-session";
  });
  await expect
    .poll(() =>
      playground.evaluate(element => (element as HTMLElement & { session?: string }).session))
    .toBe(initialSession);
  await expect
    .poll(() => editor.evaluate(element => (element as HTMLElement & { value: string }).value))
    .toBe(draft);

  page.once("dialog", dialog => dialog.dismiss());
  await page.locator("select[aria-label=\"Scenario\"]").selectOption("rbac");
  await expect(playground).toHaveAttribute("scenario", "abac");
  await expect(page.locator("select[aria-label=\"Scenario\"]")).toHaveValue("abac");
  await expect
    .poll(() => editor.evaluate(element => (element as HTMLElement & { value: string }).value))
    .toBe(draft);

  page.once("dialog", dialog => dialog.accept());
  await page.locator("select[aria-label=\"Scenario\"]").selectOption("rbac");
  await expect(playground).toHaveAttribute("scenario", "rbac");
  await expect
    .poll(() => editor.evaluate(element => (element as HTMLElement & { value: string }).value))
    .toContain("export function rulesFor(user: User)");
  await expect
    .poll(() => editor.evaluate(element => (element as HTMLElement & { value: string }).value))
    .not.toBe(draft);
});

test("editor load failure leaves the applied source readable and can recover", async ({ page }) => {
  let blocked = true;
  await page.route("**/assets/monaco-setup-*.js", route =>
    blocked ? route.abort() : route.continue());
  await page.goto("/");
  const editor = page.locator("casl-playground casl-ability-editor");
  const retry = editor.getByRole("button", { name: "Retry editor" });
  await expect(retry).toBeVisible();
  await expect(editor.locator("pre")).toContainText("export function rulesFor(user: User)");
  blocked = false;
  await retry.click();
  await expect(editor.locator(".monaco-editor")).toBeVisible();
});

test("TypeScript worker reports semantic diagnostics", async ({ page }) => {
  await page.addInitScript(() => {
    (
      globalThis as typeof globalThis & { MonacoEnvironment: { globalAPI: boolean } }
    ).MonacoEnvironment = { globalAPI: true };
  });
  await page.goto("/");
  const editor = page.locator("casl-playground casl-ability-editor");
  await editor.locator(".monaco-editor").waitFor();
  await editor.evaluate((element) => {
    (element as HTMLElement & { value: string }).value = "const x: string = 1;";
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const monaco = (
          globalThis as typeof globalThis & {
            monaco: { editor: { getModelMarkers(filter: object): { message: string }[] } };
          }
        ).monaco;
        return monaco.editor
          .getModelMarkers({})
          .some(marker =>
            marker.message.includes("Type 'number' is not assignable to type 'string'"));
      }))
    .toBe(true);
});

test("editor resolves the installed @casl/ability types", async ({ page }) => {
  await page.addInitScript(() => {
    (
      globalThis as typeof globalThis & { MonacoEnvironment: { globalAPI: boolean } }
    ).MonacoEnvironment = { globalAPI: true };
  });
  await page.goto("/");
  const editor = page.locator("casl-playground casl-ability-editor");
  await editor.locator(".monaco-editor").waitFor();
  await editor.evaluate((element) => {
    (element as HTMLElement & { value: string }).value
      = "import { AbilityBuilder } from '@casl/ability';\nnew AbilityBuilder(123);";
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const monaco = (
          globalThis as typeof globalThis & {
            monaco: { editor: { getModelMarkers(filter: object): { message: string }[] } };
          }
        ).monaco;
        return monaco.editor.getModelMarkers({}).map(marker => marker.message);
      }))
    .toEqual(expect.arrayContaining([expect.stringContaining("Argument of type 'number'")]));
});

test("symbol hover shows the User type in ability definitions", async ({ page }) => {
  await page.addInitScript(() => {
    (
      globalThis as typeof globalThis & { MonacoEnvironment: { globalAPI: boolean } }
    ).MonacoEnvironment = { globalAPI: true };
  });
  await page.goto("/");
  const editor = page.locator("casl-playground casl-ability-editor");
  const surface = editor.locator(".monaco-editor");
  await surface.waitFor();
  await expect
    .poll(() => editor.evaluate(element => (element as HTMLElement & { value: string }).value))
    .toContain("rulesFor(user: User)");
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          globalThis as typeof globalThis & {
            monaco: { editor: { getModels(): { getLanguageId(): string }[] } };
          }
        ).monaco.editor
          .getModels()[0]
          .getLanguageId()))
    .toBe("typescript");
  const point = await surface
    .locator(".view-line")
    .filter({ hasText: "user: User" })
    .first()
    .evaluate((line) => {
      const index = line.textContent?.indexOf("user:") ?? -1;
      if (index < 0) throw new Error("Could not find user symbol in the rendered editor line");
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let offset = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const length = node.textContent?.length ?? 0;
        if (offset + length <= index + 2) {
          offset += length;
          continue;
        }
        const range = document.createRange();
        range.setStart(node, index + 2 - offset);
        range.setEnd(node, index + 3 - offset);
        const bounds = range.getBoundingClientRect();
        return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      }
      throw new Error("Could not locate user symbol coordinates");
    });
  await page.mouse.move(point.x, point.y);
  await expect(page.locator("body .casl-monaco-overflow .hover-row")).toContainText("user: User");
  await page.mouse.move(0, 0);
  await expect(page.locator("body .casl-monaco-overflow .hover-row")).toBeHidden();
});
