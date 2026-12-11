import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
// eslint-disable-next-line import-x/no-unresolved
import typeScriptWorkerUrl from "virtual:typescript-worker";

const environment = globalThis as typeof globalThis & {
  MonacoEnvironment?: { getWorker(moduleId: string, label: string): Worker };
};
environment.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    return label === "typescript"
      ? new Worker(typeScriptWorkerUrl, { type: "module" })
      : new EditorWorker();
  },
};
