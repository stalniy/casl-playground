import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker.js?worker";

const environment = globalThis as typeof globalThis & {
  MonacoEnvironment?: { getWorker(moduleId: string, label: string): Worker };
};
environment.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    return label === "typescript" ? new TypeScriptWorker() : new EditorWorker();
  },
};
