declare module 'virtual:playground-types/*' {
  const environment: {
    files: Record<string, string>;
    bindings: string[];
    declarations: string;
  };
  export default environment;
}

// Monaco exposes this worker entry point at runtime without declarations for its subclassing API.
declare module 'monaco-editor/languages/features/typescript/ts.worker.js' {
  export class TypeScriptWorker {
    constructor(context: unknown, createData: unknown);
    getExtraLibs(): Record<string, { content: string; version: number }>;
    getScriptVersion(fileName: string): string;
    getScriptSnapshot(fileName: string): ScriptSnapshot | undefined;
    getSyntacticDiagnostics(fileName: string): Promise<Diagnostic[]>;
    getSemanticDiagnostics(fileName: string): Promise<Diagnostic[]>;
    getSuggestionDiagnostics(fileName: string): Promise<Diagnostic[]>;
  }

  type ScriptSnapshot = Pick<import('typescript').IScriptSnapshot, 'getText' | 'getLength' | 'getChangeRange'>;
  type Diagnostic = Pick<import('typescript').Diagnostic, 'code' | 'start' | 'length'>;

  export function initialize(factory: (...args: ConstructorParameters<typeof TypeScriptWorker>) => TypeScriptWorker): void;
}
