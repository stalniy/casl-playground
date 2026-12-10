import { editor } from 'monaco-editor/editor/editor.api.js';
import { getTypeScriptWorker, typescriptDefaults, ScriptTarget, ModuleKind, ModuleResolutionKind } from 'monaco-editor/languages/features/typescript/register.js';
import 'monaco-editor/languages/definitions/typescript/register.js';
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';

export const createWorker = () => new TypeScriptWorker();

typescriptDefaults.setCompilerOptions({
  allowNonTsExtensions: true,
  target: ScriptTarget.ESNext,
  module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.NodeJs,
  strict: true,
  noEmit: true,
});
typescriptDefaults.setModeConfiguration({ completionItems: true, diagnostics: true });
typescriptDefaults.addExtraLib(`
  declare class Ability<T = unknown> {}
  declare class AbilityBuilder<T = unknown> {
    constructor(factory: unknown);
    can(...args: unknown[]): void;
    cannot(...args: unknown[]): void;
    build(): T;
  }
  declare const createMongoAbility: unknown;
`, 'file:///casl-playground-globals.d.ts');

export async function enableTypeScript(model: editor.ITextModel) {
  editor.setModelLanguage(model, 'typescript');
  // Monaco registers the service when it encounters the model language. That callback
  // loads tsMode asynchronously, so wait for registration before checking the worker.
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const worker = await getTypeScriptWorker();
      await worker(model.uri);
      return;
    } catch (error) {
      if (error !== 'TypeScript not registered!' || attempt === 99) throw error;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
}
