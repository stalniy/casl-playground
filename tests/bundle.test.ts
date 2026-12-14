import { build } from "vite";
import { describe, expect, it } from "vitest";

describe("Production bundle", () => {
  it("shares one TypeScript compiler between policy evaluation and Monaco's worker", async () => {
    const result = await build({
      logLevel: "silent",
      build: { write: false, reportCompressedSize: false },
    });
    if ("close" in result) throw new Error("Expected a completed build.");
    const bundles = Array.isArray(result) ? result : [result];
    const output = bundles.flatMap(bundle => bundle.output);
    const compilerSignature
      = /function createSourceFile\(|TypeScript Compiler|SyntaxKind\[SyntaxKind/;
    const compilers = output.filter(file => file.fileName.endsWith(".js") && compilerSignature.test(
      file.type === "chunk" ? file.code : String(file.source),
    ));
    expect(compilers.map(file => file.fileName)).toHaveLength(1);
    const compiler = compilers[0];
    expect(compiler.fileName).toMatch(/typescriptServices-/);
    const workers = output.filter(file => /\/ts\.worker-.*\.js$/.test(file.fileName));
    expect(workers).toHaveLength(1);
    const worker = workers[0];
    expect(worker.type === "chunk" && worker.imports).toContain(compiler.fileName);
    const runtime = output.find(file => file.fileName === "worker-integration.js");
    expect(runtime?.type === "chunk" && runtime.imports).toContain(compiler.fileName);

    const dependencies = new Set<string>();
    function visit(name: string) {
      if (dependencies.has(name)) return;
      dependencies.add(name);
      const file = output.find(file => file.fileName === name);
      if (file?.type !== "chunk") return;
      for (const dependency of [...file.imports, ...file.dynamicImports]) visit(dependency);
      expect(Object.keys(file.modules)).not.toContainEqual(expect.stringContaining("/ses/"));
    }
    visit("casl-playground.js");
    expect(dependencies).not.toContain(compiler.fileName);
  }, 20_000);
});
