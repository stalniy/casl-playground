import { editor, languages, Uri, KeyCode, KeyMod, type Environment } from 'monaco-editor/editor';
import 'monaco-editor/features/bracketMatching/register';
import 'monaco-editor/features/comment/register';
import 'monaco-editor/features/contextmenu/register';
import 'monaco-editor/features/codicon/register';
import 'monaco-editor/features/find/register';
import 'monaco-editor/features/folding/register';
import 'monaco-editor/features/format/register';
import 'monaco-editor/features/gotoError/register';
import 'monaco-editor/features/gotoSymbol/register';
import 'monaco-editor/features/hover/register';
import 'monaco-editor/features/parameterHints/register';
import 'monaco-editor/features/rename/register';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/typescript/register';
import {
  javascriptDefaults, typescriptDefaults, ModuleKind, ModuleResolutionKind, ScriptTarget,
} from 'monaco-editor/languages/features/typescript/register';
import EditorWorker from 'monaco-editor/editor/common/services/editorWebWorkerMain.js?worker';
import PlaygroundWorker from './editor-types.worker?worker';

const existing = globalThis.MonacoEnvironment;
const environment: Environment = {
  ...existing,
  getWorker(workerId, label) {
    if (label === 'typescript' || label === 'javascript') return new PlaygroundWorker();
    if (existing?.getWorker) return existing.getWorker(workerId, label);
    if (existing?.getWorkerUrl) return new Worker(existing.getWorkerUrl(workerId, label), { type: 'module' });
    return new EditorWorker();
  },
};
globalThis.MonacoEnvironment = environment;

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

// Reserve token color slots so each shadow root can use its own playground theme.
const [text, background, comment, literal, string, keyword, type] = [
  '20283A', 'F3F5FA', '576680', '96431F', '237440', '7038A4', '006D72',
];
export const themeName = 'casl-playground';
editor.defineTheme(themeName, {
  base: 'vs',
  inherit: false,
  colors: {},
  encodedTokensColors: [text, background, comment, literal, string, keyword, type],
  rules: [
    { token: '', foreground: text, background },
    { token: 'comment', foreground: comment, fontStyle: 'italic' },
    { token: 'number', foreground: literal },
    { token: 'constant', foreground: literal },
    { token: 'string', foreground: string },
    { token: 'regexp', foreground: string },
    { token: 'keyword', foreground: keyword },
    { token: 'type', foreground: type },
  ],
});

const cssModules = import.meta.glob<string>(
  '/node_modules/monaco-editor/esm/vs/{base,editor,platform}/**/*.css',
  { eager: true, import: 'default', query: '?inline' },
);
const sheet = new CSSStyleSheet();
sheet.replaceSync(Object.values(cssModules).join('\n'));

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

export { editor, languages, Uri, KeyCode, KeyMod, javascriptDefaults, typescriptDefaults, sheet };

export { playgroundCompletions } from './editor-completions';
