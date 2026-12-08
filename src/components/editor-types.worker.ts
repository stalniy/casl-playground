import { initialize, TypeScriptWorker } from 'monaco-editor/languages/features/typescript/ts.worker.js';

class PlaygroundTypeScriptWorker extends TypeScriptWorker {
  #context(fileName: string) {
    if (!/^file:\/\/\/casl-editor\/\d+\/source\.[jt]s$/.test(fileName)) return;
    return this.getExtraLibs()[fileName.replace(/source\.[jt]s$/, 'context.d.ts')];
  }

  getScriptVersion(fileName: string) {
    const version = super.getScriptVersion(fileName);
    const context = this.#context(fileName);
    return context ? `${version}:${context.version}` : version;
  }

  getScriptSnapshot(fileName: string) {
    const snapshot = super.getScriptSnapshot(fileName);
    const context = this.#context(fileName);
    if (!snapshot || !context) return snapshot;
    // Keep source offsets intact. The invisible import scopes the runtime bindings to this model.
    const bindings = context.content.slice(3, context.content.indexOf('\n'));
    const text = snapshot.getText(0, snapshot.getLength()) + `\n;\nimport { ${bindings} } from './context';\n`;
    return {
      getText: (start: number, end: number) => text.slice(start, end),
      getLength: () => text.length,
      getChangeRange: () => undefined,
    };
  }

  async getSemanticDiagnostics(fileName: string) {
    const diagnostics = await super.getSemanticDiagnostics(fileName);
    return this.#visibleDiagnostics(fileName, diagnostics).filter(diagnostic =>
      // Schema source is executed as a function body.
      !fileName.startsWith('file:///casl-editor/') || !fileName.endsWith('/source.js') || diagnostic.code !== 1108);
  }

  async getSyntacticDiagnostics(fileName: string) {
    return this.#visibleDiagnostics(fileName, await super.getSyntacticDiagnostics(fileName));
  }

  async getSuggestionDiagnostics(fileName: string) {
    return this.#visibleDiagnostics(fileName, await super.getSuggestionDiagnostics(fileName));
  }

  #visibleDiagnostics<T extends { start?: number }>(fileName: string, diagnostics: T[]) {
    if (!this.#context(fileName)) return diagnostics;
    const length = super.getScriptSnapshot(fileName)?.getLength() ?? 0;
    return diagnostics.filter(({ start = 0 }) => start < length);
  }
}

self.onmessage = () => initialize((...args) => new PlaygroundTypeScriptWorker(...args));
