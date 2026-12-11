import * as casl from "@casl/ability";
import * as ucastCore from "@ucast/core";
import * as ucastJs from "@ucast/js";
import * as ucastMongo from "@ucast/mongo";
import * as ucastMongo2js from "@ucast/mongo2js";
import { Parser } from "acorn";
import * as ts from "typescript";
import type { Identity, ScenarioId } from "../app/domain";
import { abilityImportPaths } from "./ability-imports";
import { abilityFromRules, validateRules } from "./validated-rules";
import { EvaluationError, maxAbilitySourceLength } from "./evaluation";

export { maxAbilitySourceLength } from "./evaluation";

const bundledModules: Record<typeof abilityImportPaths[number], Record<string, unknown>> = {
  "@casl/ability": { ...casl },
  "@ucast/core": { ...ucastCore },
  "@ucast/js": { ...ucastJs },
  "@ucast/mongo": { ...ucastMongo },
  "@ucast/mongo2js": { ...ucastMongo2js },
};
const supportedImports = `Only named imports from ${abilityImportPaths.join(", ")} are supported.`;

export function compileEditedAbility(source: string, scenario: ScenarioId) {
  try {
    if (source.length > maxAbilitySourceLength)
      throw new Error("The ability definition exceeds the editor limit.");
    const output = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        verbatimModuleSyntax: true,
      },
      reportDiagnostics: true,
    });
    const diagnostic = output.diagnostics?.find(d => d.category === ts.DiagnosticCategory.Error);
    if (diagnostic) {
      const position = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
      const location = position ? ` (${position.line + 1}:${position.character + 1})` : "";
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n") + location);
    }
    const code = output.outputText;
    const program = Parser.parse(code, { ecmaVersion: "latest", sourceType: "module", locations: true });
    const edits: { start: number; end: number; text: string }[] = [];
    let entry = "";
    const bindings = new Map<string, unknown>();
    const nodes: unknown[] = [program];
    while (nodes.length) {
      const node = nodes.pop();
      if (!node || typeof node !== "object") continue;
      if ("type" in node && node.type === "ImportExpression")
        throw new Error(`Runtime imports are unsupported. ${supportedImports}`);
      nodes.push(...Object.values(node));
    }
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration") {
        const moduleName = statement.source.value;
        if (typeof moduleName !== "string" || !Object.hasOwn(bundledModules, moduleName)
          || !statement.specifiers.length
          || statement.specifiers.some(s => s.type !== "ImportSpecifier"))
          throw new Error(supportedImports);
        const bundled = bundledModules[moduleName as typeof abilityImportPaths[number]];
        for (const s of statement.specifiers) {
          if (s.type !== "ImportSpecifier") throw new Error("Invalid import.");
          const name = s.imported.type === "Identifier" ? s.imported.name : s.imported.value;
          if (typeof name !== "string" || !Object.hasOwn(bundled, name)) throw new Error(`Unknown export from ${moduleName}: ${name}.`);
          bindings.set(s.local.name, bundled[name]);
        }
        edits.push({ start: statement.start, end: statement.end, text: "" });
        continue;
      }
      if (statement.type === "ExportAllDeclaration" || statement.type === "ExportDefaultDeclaration")
        throw new Error("Re-exports and default exports are unsupported.");
      if (statement.type === "ExportNamedDeclaration") {
        const declaration = statement.declaration;
        if (statement.source || statement.specifiers.length)
          throw new Error("Re-exports are unsupported.");
        if (declaration?.type !== "FunctionDeclaration" || declaration.id?.name !== "rulesFor")
          throw new Error("Only export function rulesFor(user) is supported as a policy entry point.");
        if (declaration.async || declaration.generator) throw new Error("The entry point must be synchronous.");
        if (entry) throw new Error("Provide one rulesFor entry point.");
        entry = declaration.id.name;
        edits.push({ start: statement.start, end: declaration.start, text: "" });
      }
    }
    if (!entry) throw new Error("Provide an export function rulesFor(user) entry point.");
    let prepared = code;
    for (const edit of edits.reverse())
      prepared = prepared.slice(0, edit.start) + edit.text + prepared.slice(edit.end);
    const define = new Function(...bindings.keys(), `"use strict"; return (() => {\n${prepared}\nreturn ${entry}; })();`)(...bindings.values());
    return (user: Identity) => {
      try {
        const result = define(structuredClone(user));
        if (!result || typeof result.then === "function" || (Array.isArray(result) || !(result instanceof casl.Ability)))
          throw new EvaluationError("invalid_source", "Return a bundled CASL ability synchronously.");
        return abilityFromRules(validateRules(result.rules, scenario), scenario);
      }
      catch (error) {
        throw EvaluationError.from(error);
      }
    };
  }
  catch (error) {
    throw EvaluationError.from(error);
  }
}
