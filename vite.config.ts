import { defineConfig, minify } from "vite";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";

const contentSecurityPolicy = "connect-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'";
const liveHelperSource = process.env.NODE_ENV === "development" ? " http://localhost:8400" : "";
const devContentSecurityPolicy = `connect-src 'self'${liveHelperSource}; script-src 'self' 'unsafe-eval' 'unsafe-inline'${liveHelperSource}`;

export default defineConfig({
  base: "./",
  optimizeDeps: {
    exclude: [
      "monaco-editor/languages/features/typescript/ts.worker.js",
      "monaco-editor/languages/features/typescript/lib/typescriptServices.js",
      "@electric-sql/pglite",
    ],
  },
  plugins: [{
    name: "typescript-compiler-dev",
    apply: "serve",
    enforce: "pre",
    async load(id) {
      const file = id.split("?")[0];
      if (file.endsWith("/languages/features/typescript/lib/typescriptServices.js")) {
        const { code, errors } = await minify(file, await readFile(file, "utf8"), { module: true });
        if (errors.length) this.error(errors.map(error => error.message).join("\n"));
        return { code, map: { mappings: "" } };
      }
    },
  }, {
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
  }, {
    name: "pglite-preload",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, { path, bundle }) {
        if (path !== "/index.html" || !bundle) return;

        return ["pglite.wasm", "pglite.data"].map((name) => {
          const asset = Object.values(bundle).find(
            item => item.type === "asset" && item.names.includes(name),
          );
          if (!asset) throw new Error(`Missing PGlite asset: ${name}`);

          return {
            tag: "link",
            injectTo: "head-prepend",
            attrs: {
              rel: "preload",
              as: "fetch",
              crossorigin: "anonymous",
              href: `./${asset.fileName}`,
            },
          };
        });
      },
    },
  }],
  server: {
    host: "0.0.0.0",
    headers: {
      "Service-Worker-Allowed": "/",
      "Content-Security-Policy": devContentSecurityPolicy,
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
        "casl-playground": resolve("src/ui/casl-playground.ts"),
        "casl-worker": resolve("src/ui/serviceWorker/worker.ts"),
        "worker-integration": resolve("src/ui/serviceWorker/worker-integration.ts"),
      },
      output: {
        entryFileNames: chunk => chunk.name === "ts.worker" ? "assets/ts.worker-[hash].js" : "[name].js",
      },
    },
  },
});
