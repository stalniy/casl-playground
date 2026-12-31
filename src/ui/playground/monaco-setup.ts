import { editor, Uri } from "monaco-editor/editor/editor.api.js";
import "monaco-editor/editor/common/services/treeViewsDndService.js";
import "monaco-editor/editor/contrib/suggest/browser/suggestController.js";
import "monaco-editor/editor/contrib/hover/browser/hoverContribution.js";
import "monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js";
import "monaco-editor/editor/contrib/clipboard/browser/clipboard.js";
import "monaco-editor/editor/contrib/find/browser/findController.js";
import "monaco-editor/editor/contrib/gotoError/browser/gotoError.js";
import "monaco-editor/editor/contrib/comment/browser/comment.js";
import "monaco-editor/editor/contrib/codelens/browser/codeLensCache.js";
import "monaco-editor/languages/definitions/sql/register.js";
import "monaco-editor/languages/features/json/register.js";
import "./monaco-environment.ts";
import monacoCSS from "../../../node_modules/monaco-editor/min/vs/editor/editor.main.css?inline";

const editorStyles = new CSSStyleSheet();
editorStyles.replaceSync(monacoCSS);

editor.defineTheme("casl-light", {
  base: "vs",
  inherit: true,
  rules: [
    { token: "keyword", foreground: "7038a4" },
    { token: "string", foreground: "237440" },
    { token: "number", foreground: "96431f" },
    { token: "type", foreground: "006d72" },
  ],
  colors: {
    "editor.background": "#f3f5fa",
    "editor.foreground": "#20283a",
    "editorLineNumber.foreground": "#576680",
    "editorCursor.foreground": "#20283a",
    "editorSuggestWidget.background": "#ffffff",
    "editorSuggestWidget.foreground": "#20283a",
    "editorSuggestWidget.selectedBackground": "#daf3eb",
    "editorSuggestWidget.border": "#d7dfed",
    "editorSuggestWidget.selectedForeground": "#20283a",
    "editorSuggestWidget.selectedIconForeground": "#006d72",
    "editorSuggestWidget.highlightForeground": "#006d72",
    "editorSuggestWidget.focusHighlightForeground": "#006d72",
    "editorHoverWidget.background": "#ffffff",
    "editorHoverWidget.foreground": "#20283a",
  },
});
editor.defineTheme("casl-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "keyword", foreground: "c6a9f6" },
    { token: "string", foreground: "a7dbad" },
    { token: "number", foreground: "f2bf8b" },
    { token: "type", foreground: "82dbd5" },
  ],
  colors: {
    "editor.background": "#101523",
    "editor.foreground": "#e8ecf7",
    "editorLineNumber.foreground": "#a7b3cd",
    "editorCursor.foreground": "#e8ecf7",
    "editorSuggestWidget.background": "#1d2538",
    "editorSuggestWidget.foreground": "#e8ecf7",
    "editorSuggestWidget.selectedBackground": "#1b383b",
    "editorSuggestWidget.border": "#2b354d",
    "editorSuggestWidget.selectedForeground": "#e8ecf7",
    "editorSuggestWidget.selectedIconForeground": "#82dbd5",
    "editorSuggestWidget.highlightForeground": "#82dbd5",
    "editorSuggestWidget.focusHighlightForeground": "#82dbd5",
    "editorHoverWidget.background": "#1d2538",
    "editorHoverWidget.foreground": "#e8ecf7",
  },
});

export type TypeScriptValidation = "pending" | "valid" | "invalid" | "unavailable";

export interface MonacoHandle {
  setValue(value: string): void;
  setDeclarations(content: string): void;
  validationFor(value: string, declarations: string): TypeScriptValidation;
  setTheme(theme: "light" | "dark"): void;
  layout(): void;
  focus(): void;
  dispose(): void;
  restrictEditing(lines: number[]): void;
}

export function mountMonaco(
  container: HTMLElement,
  value: string,
  theme: "light" | "dark",
  onInput: (value: string) => void,
  onLanguageError: (message: string) => void,
  onValidationChange: () => void,
  language = "typescript",
): MonacoHandle {
  const rootNode = container.getRootNode() as ShadowRoot;
  if (!rootNode.adoptedStyleSheets.includes(editorStyles))
    rootNode.adoptedStyleSheets = [editorStyles, ...rootNode.adoptedStyleSheets];
  editor.setTheme(`casl-${theme}`);
  const overflow = document.createElement("div");
  overflow.className = `monaco-editor casl-monaco-overflow ${theme === "dark" ? "vs-dark" : "vs"}`;
  overflow.style.cssText = "position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:100";

  const popupStyles = document.createElement("style");
  popupStyles.textContent = monacoCSS;
  const popupColors = document.createElement("style");
  overflow.append(popupStyles, popupColors);
  document.body.append(overflow);
  const model = editor.createModel(
    value,
    language === "typescript" ? "plaintext" : language,
    Uri.parse(
      `file:///casl-playground/${crypto.randomUUID()}/editor.${language === "sql" ? "sql" : language === "json" ? "json" : "ts"}`,
    ),
  );
  const instance = editor.create(container, {
    model,
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    scrollbar: { alwaysConsumeMouseWheel: false },
    lineNumbers: "on",
    wordWrap: "on",
    fontSize: 13,
    fixedOverflowWidgets: true,
    overflowWidgetsDomNode: overflow,
    suggest: { showWords: false },
    quickSuggestions: {
      other: true,
      comments: true,
      strings: true,
    },
    hover: {
      enabled: "on",
    },
    inlayHints: {
      enabled: "on",
    },
    parameterHints: {
      enabled: true,
    },
  });
  const syncOverflowTheme = (next: "light" | "dark") => {
    overflow.classList.toggle("vs-dark", next === "dark");
    overflow.classList.toggle("vs", next === "light");
    const root = instance.getDomNode();
    if (!root) return;
    const style = getComputedStyle(root);
    for (let index = 0; index < style.length; index++) {
      const property = style.item(index);
      if (property.startsWith("--vscode-"))
        overflow.style.setProperty(property, style.getPropertyValue(property));
    }

    popupColors.textContent = rootNode.querySelector("style.monaco-colors")?.textContent ?? "";
  };
  syncOverflowTheme(theme);
  const colorStyles = rootNode.querySelector("style.monaco-colors");
  const colorObserver = new MutationObserver(() => {
    popupColors.textContent = colorStyles?.textContent ?? "";
  });
  if (colorStyles)
    colorObserver.observe(colorStyles, { childList: true, characterData: true, subtree: true });
  let currentTheme = theme;
  const activateTheme = () => {
    editor.setTheme(`casl-${currentTheme}`);
    syncOverflowTheme(currentTheme);
  };
  const focusListener = instance.onDidFocusEditorText(activateTheme);
  let lockedLines: number[] = [];
  let previousValue = model.getValue();
  let restoring = false;
  let previousSelections = instance.getSelections();
  const selectionListener = instance.onDidChangeCursorSelection(() => {
    if (!restoring) previousSelections = instance.getSelections();
  });
  const listener = instance.onDidChangeModelContent((event) => {
    if (restoring) return;
    const touchesLocked = event.changes.some(change => lockedLines.some(line =>
      change.range.startLineNumber <= line && change.range.endLineNumber >= line));
    if (touchesLocked) {
      restoring = true;
      model.setValue(previousValue);
      if (previousSelections) instance.setSelections(previousSelections);
      restoring = false;
      return;
    }
    previousValue = model.getValue();
    onInput(previousValue);
  });

  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  const hoverListener = instance.onMouseMove((event) => {
    clearTimeout(hoverTimer);
    if (event.target.type !== 6 || !event.target.range) return;
    const range = event.target.range;
    const { clientX, clientY } = event.event.browserEvent;
    hoverTimer = setTimeout(() => {
      const root = container.getRootNode();
      const hit
        = root instanceof ShadowRoot
          ? root.elementFromPoint(clientX, clientY)
          : document.elementFromPoint(clientX, clientY);
      if (!hit || !container.contains(hit)) return;
      const hover = instance.getContribution("editor.contrib.contentHover") as unknown as {
        isHoverVisible: boolean;
        showContentHover(
          range: {
            startLineNumber: number;
            startColumn: number;
            endLineNumber: number;
            endColumn: number;
          },
          mode: number,
          source: number,
          focus: boolean,
        ): void;
      } | null;

      if (!hover?.isHoverVisible) hover?.showContentHover(range, 1, 0, false);
    }, 350);
  });
  let disposed = false;
  let declarations = "";
  let schema: { dispose(): void } | undefined;
  let typescript: typeof import("./monaco-typescript.ts") | undefined;
  let validate: typeof import("./monaco-typescript.ts").hasTypeScriptIssues | undefined;
  let validation: TypeScriptValidation = "pending";
  let validationVersion = 0;
  let validatedModelVersion = 0;
  let validationTimer: ReturnType<typeof setTimeout> | undefined;
  const setValidation = (next: TypeScriptValidation) => {
    if (validation === next) return;
    validation = next;
    onValidationChange();
  };
  const scheduleValidation = () => {
    if (!validate) return;
    const check = validate;
    const version = ++validationVersion;
    const modelVersion = model.getVersionId();
    setValidation("pending");
    clearTimeout(validationTimer);
    validationTimer = setTimeout(async () => {
      try {
        const issues = await check(model);
        if (!disposed && version === validationVersion) {
          validatedModelVersion = modelVersion;
          setValidation(issues ? "invalid" : "valid");
        }
      }
      catch {
        if (!disposed && version === validationVersion) setValidation("unavailable");
      }
    }, 250);
  };
  const validationListener = model.onDidChangeContent(scheduleValidation);

  if (language === "typescript") {
    requestAnimationFrame(() => {
      if (disposed) return;
      void import("./monaco-typescript.ts")
        .then(async (module) => {
          if (disposed) return;
          typescript = module;
          schema = module.registerSchema(model, declarations);
          await module.enableTypeScript(model);
          if (disposed) return;
          validate = module.hasTypeScriptIssues;
          scheduleValidation();
        })
        .catch((error) => {
          if (disposed) return;
          setValidation("unavailable");
          onLanguageError(error instanceof Error ? error.message : String(error));
        });
    });
  }

  return {
    setDeclarations(content) {
      if (content === declarations) return;
      declarations = content;
      if (typescript) {
        schema?.dispose();
        schema = typescript.registerSchema(model, content);
        scheduleValidation();
      }
    },
    validationFor(value, content) {
      if (validation === "unavailable") return validation;
      if (model.getVersionId() !== validatedModelVersion
        || model.getValue() !== value || declarations !== content) return "pending";
      return validation;
    },
    restrictEditing(lines: number[]) {
      lockedLines = [...lines];
    },
    setValue(next) {
      if (model.getValue() !== next) {
        restoring = true;
        model.setValue(next);
        previousValue = next;
        restoring = false;
      }
    },
    setTheme(next) {
      currentTheme = next;
      activateTheme();
    },
    layout() {
      instance.layout();
    },
    focus() {
      instance.focus();
    },
    dispose() {
      disposed = true;
      schema?.dispose();
      clearTimeout(hoverTimer);
      clearTimeout(validationTimer);
      colorObserver.disconnect();
      hoverListener.dispose();
      focusListener.dispose();
      listener.dispose();
      validationListener.dispose();
      selectionListener.dispose();
      instance.dispose();
      model.dispose();
      overflow.remove();
    },
  };
}
