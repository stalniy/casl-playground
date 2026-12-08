import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/typescript/register';
import {
  javascriptDefaults, typescriptDefaults, ModuleKind, ModuleResolutionKind, ScriptTarget,
} from 'monaco-editor/languages/features/typescript/register';

for (const defaults of [javascriptDefaults, typescriptDefaults]) {
  defaults.setModeConfiguration({ ...defaults.modeConfiguration, codeActions: false });
  defaults.setCompilerOptions({
    allowJs: true,
    checkJs: true,
    target: ScriptTarget.ESNext,
    module: ModuleKind.ESNext,
    moduleResolution: ModuleResolutionKind.NodeJs,
    strictNullChecks: true,
    skipLibCheck: true,
    types: [],
  });
}

const libraryFiles = new Map<typeof typescriptDefaults, Set<string>>();
export function addEditorLibraries(defaults: typeof typescriptDefaults, files: Record<string, string>) {
  const known = libraryFiles.get(defaults) ?? new Set<string>();
  const entries = Object.entries(files).filter(([uri]) => !known.has(uri));
  if (!entries.length) return;
  for (const [uri, contents] of entries) {
    defaults.addExtraLib(contents, uri);
    known.add(uri);
  }
  libraryFiles.set(defaults, known);
}

export { javascriptDefaults, typescriptDefaults };
export { playgroundCompletions } from './editor-completions';
