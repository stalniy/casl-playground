import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  base: "./",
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
