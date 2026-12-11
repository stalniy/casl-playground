import { build, defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  base: "./",
  plugins: [{
    name: "ability-worker-bundle",
    resolveId(id) { if (id === "virtual:ability-worker") return "\0virtual:ability-worker"; },
    async load(id) {
      if (id !== "\0virtual:ability-worker") return;
      const result = await build({
        configFile: false,
        logLevel: "error",
        build: {
          write: false,
          target: "es2022",
          minify: true,
          lib: { entry: resolve("src/runtime/ability-execution-worker.ts"), formats: ["iife"], name: "AbilityWorker" },
        },
      });
      const outputs = Array.isArray(result) ? result : [result];
      const chunk = outputs.flatMap(output => "output" in output ? output.output : []).find(output => output.type === "chunk");
      if (!chunk || chunk.type !== "chunk") throw new Error("Missing execution bundle.");
      return `export default ${JSON.stringify(chunk.code)}`;
    },
  }],
  server: { headers: { "Service-Worker-Allowed": "/" } },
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
      output: { entryFileNames: "[name].js" },
    },
  },
});
