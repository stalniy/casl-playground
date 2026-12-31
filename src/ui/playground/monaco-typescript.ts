import { editor, languages } from "monaco-editor/editor/editor.api.js";
import { getTypeScriptWorker, typescriptDefaults, ScriptTarget, ModuleKind, ModuleResolutionKind } from "monaco-editor/languages/features/typescript/register.js";
import "monaco-editor/languages/definitions/typescript/register.js";
import "./monaco-environment.ts";

const EDITOR_IMPORT_PATHS = [
  "@casl/ability",
  "@ucast/core",
  "@ucast/js",
  "@ucast/mongo",
  "@ucast/mongo2js",
  "./schema.ts",
] as const;

typescriptDefaults.setCompilerOptions({
  allowNonTsExtensions: true,
  target: ScriptTarget.ESNext,
  module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.NodeJs,
  strict: true,
  noEmit: false,
  verbatimModuleSyntax: true,
});
typescriptDefaults.setModeConfiguration({ completionItems: true, diagnostics: true, hovers: true });

languages.registerCompletionItemProvider("typescript", {
  triggerCharacters: ["'", "\"", "@", "/"],
  provideCompletionItems(model, position) {
    const prefix = model.getValueInRange({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: position.lineNumber,
      endColumn: position.column,
    });
    const match = /\bimport\s+(?:type\s+)?\{[^}]*\}\s+from\s*["']([^"'\r\n]*)$/.exec(prefix);
    if (!match) return { suggestions: [] };
    const path = match[1];
    const suffix = model.getLineContent(position.lineNumber).slice(position.column - 1)
      .match(/^[\w@./-]*/)![0];
    const range = {
      startLineNumber: position.lineNumber,
      startColumn: position.column - path.length,
      endLineNumber: position.lineNumber,
      endColumn: position.column + suffix.length,
    };
    return {
      suggestions: EDITOR_IMPORT_PATHS.filter(name => name.startsWith(path)).map(name => ({
        label: name,
        kind: languages.CompletionItemKind.Module,
        insertText: name,
        range,
      })),
    };
  },
});

const declarations = import.meta.glob("../../../node_modules/@{casl/ability,ucast/core,ucast/js,ucast/mongo,ucast/mongo2js}/dist/types/**/*.d.ts", {
  query: "?raw",
  eager: true,
  import: "default",
}) as Record<string, string>;
for (const [path, content] of Object.entries(declarations)) {
  const packagePath = path.slice(path.indexOf("node_modules/"));
  typescriptDefaults.addExtraLib(content, `file:///${packagePath}`);
}
for (const name of EDITOR_IMPORT_PATHS) {
  typescriptDefaults.addExtraLib("export * from './dist/types/index';", `file:///node_modules/${name}/index.d.ts`);
}
export function registerSchema(model: editor.ITextModel, content: string) {
  const path = model.uri.toString().replace(/[^/]+$/, "schema.d.ts");
  return typescriptDefaults.addExtraLib(content, path);
}

export async function hasTypeScriptIssues(model: editor.ITextModel) {
  const worker = await (await getTypeScriptWorker())(model.uri);
  const path = model.uri.toString();
  const [syntax, semantic] = await Promise.all([
    worker.getSyntacticDiagnostics(path),
    worker.getSemanticDiagnostics(path),
  ]);
  return syntax.length > 0 || semantic.length > 0;
}

export async function enableTypeScript(model: editor.ITextModel) {
  editor.setModelLanguage(model, "typescript");

  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const worker = await getTypeScriptWorker();
      await worker(model.uri);
      return;
    }
    catch (error) {
      if (error !== "TypeScript not registered!" || attempt === 99) throw error;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
}
