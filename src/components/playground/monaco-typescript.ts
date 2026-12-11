import { editor, languages, Uri } from "monaco-editor/editor/editor.api.js";
import { abilityImportPaths } from "../../auth/ability-imports";
import { getTypeScriptWorker, typescriptDefaults, ScriptTarget, ModuleKind, ModuleResolutionKind } from "monaco-editor/languages/features/typescript/register.js";
import "monaco-editor/languages/definitions/typescript/register.js";
import "./monaco-environment";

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
      suggestions: abilityImportPaths.filter(name => name.startsWith(path)).map(name => ({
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
for (const name of abilityImportPaths) {
  typescriptDefaults.addExtraLib("export * from './dist/types/index';", `file:///node_modules/${name}/index.d.ts`);
}
typescriptDefaults.addExtraLib(`
  type UserRole = 'viewer' | 'projectAdmin' | 'workspaceAdmin';
  interface User {
    id: string;
    name: string;
    role: UserRole;
    tenantId: string;
  }
`, "file:///casl-playground-globals.d.ts");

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

export async function transpileTypeScript(source: string) {
  const model = editor.createModel(source, "plaintext", Uri.parse(
    `file:///casl-playground/transpile-${crypto.randomUUID()}.ts`,
  ));
  try {
    await enableTypeScript(model);
    const worker = await getTypeScriptWorker();
    const service = await worker(model.uri);
    const file = model.uri.toString();
    const diagnostics = await service.getSyntacticDiagnostics(file);
    const diagnostic = diagnostics.find(item => item.category === 1);
    if (diagnostic) {
      const position = model.getPositionAt(diagnostic.start ?? 0);
      const message = (value: string | { messageText: string; next?: unknown[] }): string => {
        if (typeof value === "string") return value;
        return [value.messageText, ...(value.next ?? []).map(item =>
          message(item as Parameters<typeof message>[0]))].join("\n");
      };
      throw new Error(`${message(diagnostic.messageText)} (${position.lineNumber}:${position.column})`);
    }
    const output = await service.getEmitOutput(file);
    const javascript = output.outputFiles.find(file => file.name.endsWith(".js"));
    if (output.emitSkipped || !javascript) throw new Error("Ability transpilation produced no JavaScript.");
    return javascript.text;
  }
  finally {
    model.dispose();
  }
}
