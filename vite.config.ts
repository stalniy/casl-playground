import { defineConfig } from "vite";
import { resolve } from "node:path";

const contentSecurityPolicy = "connect-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'";

export default defineConfig({
  base: "./",
  plugins: [{
    name: "shared-typescript-worker",
    enforce: "pre",
    transform(source, id) {
      if (this.environment.mode === "dev") return;
      if (!id.endsWith("/languages/features/typescript/workerManager.js")) return;
      const workerUrl = "new URL('ts.worker.js', import.meta.url)";
      if (!source.includes(workerUrl)) throw new Error("Monaco's TypeScript worker URL has changed.");
      return {
        code: `import typeScriptWorkerUrl from "virtual:typescript-worker";\n${source.replace(workerUrl, "typeScriptWorkerUrl")}`,
        map: null,
      };
    },
    resolveId(id) {
      if (id === "virtual:typescript-worker") return `\0${id}`;
    },
    async load(id) {
      if (id !== "\0virtual:typescript-worker") return;
      const worker = await this.resolve("monaco-editor/languages/features/typescript/ts.worker.js");
      if (!worker) throw new Error("Cannot resolve Monaco's TypeScript worker.");
      if (this.environment.mode === "dev")
        return `export default ${JSON.stringify(`/@fs${worker.id}`)};`;
      const reference = this.emitFile({ type: "chunk", id: worker.id, name: "ts.worker" });
      return `export default import.meta.ROLLUP_FILE_URL_${reference};`;
    },
  }, {
    name: "playground-csp",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: `/*\n  Content-Security-Policy: ${contentSecurityPolicy}\n`,
      });
    },
  }],
  server: {
    headers: {
      "Service-Worker-Allowed": "/",
      "Content-Security-Policy": contentSecurityPolicy,
    },
  },
  preview: { headers: { "Content-Security-Policy": contentSecurityPolicy } },
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        "index": resolve("index.html"),
        "embed": resolve("embed.html"),
        "casl-playground": resolve("src/components/casl-playground.ts"),
        "casl-worker": resolve("src/runtime/worker.ts"),
        "worker-integration": resolve("src/runtime/worker-integration.ts"),
      },
      output: {
        entryFileNames: chunk => chunk.name === "ts.worker" ? "assets/ts.worker-[hash].js" : "[name].js",
      },
    },
  },
});
