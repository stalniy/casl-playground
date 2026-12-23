import { expect } from "vitest";
import { html } from "lit";
import { render } from "vitest-browser-lit/pure";
import "monaco-editor/languages/features/typescript/tsMode.js";
import { editor as monaco } from "monaco-editor/editor/editor.api.js";
import { AbilityEditor } from "../../src/components/playground/ability-editor";
import { SchemaEditor } from "../../src/components/playground/schema-editor";
import type { EntityType } from "../../src/app/domain";

export async function setupEditor(kind: "ability" | "schema", value: string, entities: EntityType[] = [], readonlySql = "") {
  await import("../../src/components/playground/monaco-setup");
  const screen = render(kind === "ability"
    ? html`<casl-ability-editor
        .value=${value}
        .entities=${entities}
        .rootEntityTypes=${entities}
        theme="light"
      ></casl-ability-editor>`
    : html`<casl-schema-editor
        .value=${value}
        .readonlySql=${readonlySql}
        theme="light"
      ></casl-schema-editor>`);
  const element = screen.container.querySelector<AbilityEditor | SchemaEditor>(
    kind === "ability" ? "casl-ability-editor" : "casl-schema-editor",
  )!;
  try {
    await expect.poll(() => monaco.getEditors().find(instance =>
      instance.getDomNode()?.getRootNode() === element.shadowRoot)).toBeDefined();
    const editor = monaco.getEditors().find(instance =>
      instance.getDomNode()?.getRootNode() === element.shadowRoot)!;
    if (kind === "ability")
      await expect.poll(() => editor.getModel()?.getLanguageId()).toBe("typescript");
    return {
      element,
      editor,
      model: editor.getModel()!,
      async showCompletions() {
        const model = editor.getModel()!;
        editor.setPosition({
          lineNumber: model.getLineCount(),
          column: model.getLineMaxColumn(model.getLineCount()),
        });
        editor.focus();
        editor.trigger("test", "editor.action.triggerSuggest", {});
        await expect.poll(() => document.querySelector<HTMLElement>(
          ".casl-monaco-overflow .suggest-widget.visible .monaco-list-row.focused",
        )?.getClientRects().length ?? 0).toBeGreaterThan(0);
      },
      [Symbol.dispose]() { screen.unmount(); },
    };
  }
  catch (error) {
    screen.unmount();
    throw error;
  }
}
