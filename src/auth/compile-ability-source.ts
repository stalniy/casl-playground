import * as casl from "@casl/ability";
import type { AnyAbility } from "@casl/ability";
import * as ucastCore from "@ucast/core";
import * as ucastJs from "@ucast/js";
import * as ucastMongo from "@ucast/mongo";
import * as ucastMongo2js from "@ucast/mongo2js";
import { typescript as ts } from "monaco-editor/languages/features/typescript/lib/typescriptServices.js";
import "ses";
import type { Identity } from "../app/domain";

export const maxAbilitySourceLength = 12_000;
export type CreateAppAbility = (identity: Identity) => AnyAbility;

if (typeof harden === "undefined") {
  lockdown({ overrideTaming: "severe" });
}

const packages: Record<string, object> = harden({
  "@casl/ability": { ...casl },
  "@ucast/core": { ...ucastCore },
  "@ucast/js": { ...ucastJs },
  "@ucast/mongo": { ...ucastMongo },
  "@ucast/mongo2js": { ...ucastMongo2js },
});

const isolatedJSEnv = new Compartment({
  globals: {
    require: harden((name: string) => {
      if (!Object.hasOwn(packages, name)) {
        throw new Error(`Only imports from ${Object.keys(packages).join(", ")} packages are available.`);
      }
      return packages[name];
    }),
  },
  __options__: true,
});

export function compileAbilitySource(source: string): CreateAppAbility {
  if (source.length > maxAbilitySourceLength)
    throw new Error("The ability definition exceeds the editor limit.");

  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
    reportDiagnostics: true,
  });
  const error = transpiled.diagnostics?.find(
    diagnostic => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));

  const define = isolatedJSEnv.evaluate(`
    const exports = Object.create(null);
    ${transpiled.outputText}
    exports.rulesFor;
  `);

  if (typeof define !== "function") {
    throw new Error("Keep the exported function named rulesFor.");
  }

  return (identity) => {
    const ability = define(structuredClone(identity));
    if (!(ability instanceof casl.Ability)) {
      throw new Error("The ability definition must return a CASL ability.");
    }
    return ability;
  };
}
