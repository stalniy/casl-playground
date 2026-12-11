export const probeProtectedSql = () => {
  const monaco = (globalThis as typeof globalThis & { monaco: typeof import("monaco-editor") }).monaco;
  const model = monaco.editor.getModels().find(item => item.uri.path.endsWith(".sql"))!;
  const before = model.getValue();
  model.applyEdits([{ range: new monaco.Range(1, 1, 2, 1), text: "changed\n" }]);
  const protectedValue = model.getValue();
  const lastLine = model.getLineCount();
  model.applyEdits([{ range: new monaco.Range(lastLine, 1, lastLine, 1), text: "-- editable\n" }]);
  return { before, protectedValue, after: model.getValue() };
};

export const editFirstSqlLine = () => {
  const monaco = (globalThis as typeof globalThis & { monaco: typeof import("monaco-editor") }).monaco;
  const editor = monaco.editor.getEditors().find(item => item.getModel()?.uri.path.endsWith(".sql"))!;
  const lineNumber = editor.getModel()!.getLinesContent()
    .findIndex(line => line.startsWith("CREATE TABLE workspaces")) + 1;
  editor.setPosition({ lineNumber, column: 1 });
  editor.focus();
  editor.trigger("test", "type", { text: "-- first editable line" });
  return { position: editor.getPosition(), value: editor.getModel()!.getValue() };
};

export const editProtectedSqlLine = () => {
  const monaco = (globalThis as typeof globalThis & { monaco: typeof import("monaco-editor") }).monaco;
  const editor = monaco.editor.getEditors().find(item => item.getModel()?.uri.path.endsWith(".sql"))!;
  editor.setPosition({ lineNumber: 2, column: 4 });
  editor.focus();
  editor.trigger("test", "type", { text: "x" });
};

export const sqlCursor = () => {
  const monaco = (globalThis as typeof globalThis & { monaco: typeof import("monaco-editor") }).monaco;
  return monaco.editor.getEditors().find(item => item.getModel()?.uri.path.endsWith(".sql"))!
    .getPosition();
};

export const editorLanguage = () => {
  const monaco = (
    globalThis as typeof globalThis & {
      monaco: typeof import("monaco-editor/editor/editor.api.js");
    }
  ).monaco;
  const editor = monaco.editor.getEditors().find(item =>
    (item.getDomNode()?.getRootNode() as ShadowRoot)?.host?.localName === "casl-ability-editor");
  return editor?.getModel()?.getLanguageId();
};

export const registerColorCompletion = () => {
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
};

export const documentationColors = (element: HTMLElement) => ({
  keyword: getComputedStyle(element.querySelector(".mtk14")!).color,
  plain: getComputedStyle(element.querySelector(".mtk1")!).color,
});

export const completionColor = (element: HTMLElement) => getComputedStyle(element.querySelector(".monaco-list")!).color;

export const selectedCompletionColors = (element: HTMLElement) => {
  const row = element.querySelector<HTMLElement>(".monaco-list-row.focused")!;
  return {
    text: getComputedStyle(row.querySelector(".monaco-highlighted-label")!).color,
    detail: getComputedStyle(row.querySelector(".details-label")!).color,
    icon: getComputedStyle(row.querySelector(".suggest-icon")!).color,
  };
};

export const completionHighlightColor = (element: HTMLElement) =>
  getComputedStyle(
    element.querySelector(".monaco-list-row.focused .monaco-highlighted-label .highlight")!,
  ).color;

export const diagnosticMessages = () => {
  const monaco = (
    globalThis as typeof globalThis & {
      monaco: { editor: { getModelMarkers(filter: object): { message: string }[] } };
    }
  ).monaco;
  return monaco.editor.getModelMarkers({}).map(marker => marker.message);
};

export const userSymbolPosition = (line: HTMLElement) => {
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
};
