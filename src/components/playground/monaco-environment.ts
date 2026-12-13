import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import JsonWorker from "monaco-editor/languages/features/json/json.worker.js?worker";
// eslint-disable-next-line import-x/no-unresolved
import typeScriptWorkerUrl from "virtual:typescript-worker";

const environment = globalThis as typeof globalThis & {
  MonacoEnvironment?: { getWorker(moduleId: string, label: string): Worker };
};
environment.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    if (label === "json") return new JsonWorker();
    if (label === "typescript" || label === "javascript")
      return new Worker(typeScriptWorkerUrl, { type: "module" });
    return new EditorWorker();
  },
};
