import { editor } from "monaco-editor/editor/editor.api.js";
import { getTypeScriptWorker, typescriptDefaults, ScriptTarget, ModuleKind, ModuleResolutionKind } from "monaco-editor/languages/features/typescript/register.js";
import "monaco-editor/languages/definitions/typescript/register.js";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker.js?worker";

export const createWorker = () => new TypeScriptWorker();

typescriptDefaults.setCompilerOptions({
  allowNonTsExtensions: true,
  target: ScriptTarget.ESNext,
  module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.NodeJs,
  strict: true,
  noEmit: true,
});
typescriptDefaults.setModeConfiguration({ completionItems: true, diagnostics: true, hovers: true });

const declarations = import.meta.glob("../../../node_modules/@{casl/ability,ucast/core,ucast/js,ucast/mongo,ucast/mongo2js}/dist/types/**/*.d.ts", {
  query: "?raw",
  eager: true,
  import: "default",
}) as Record<string, string>;
for (const [path, content] of Object.entries(declarations)) {
  const packagePath = path.slice(path.indexOf("node_modules/"));
  typescriptDefaults.addExtraLib(content, `file:///${packagePath}`);
}
for (const name of ["casl/ability", "ucast/core", "ucast/js", "ucast/mongo", "ucast/mongo2js"]) {
  typescriptDefaults.addExtraLib("export * from './dist/types/index';", `file:///node_modules/@${name}/index.d.ts`);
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
