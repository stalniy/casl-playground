import * as casl from "@casl/ability";
import type { AnyAbility } from "@casl/ability";
import * as ucastCore from "@ucast/core";
import * as ucastJs from "@ucast/js";
import * as ucastMongo from "@ucast/mongo";
import * as ucastMongo2js from "@ucast/mongo2js";
import { typescript as ts } from "monaco-editor/languages/features/typescript/lib/typescriptServices.js";
import type { Identity, ScenarioId } from "../app/domain";

export const maxAbilitySourceLength = 12_000;
export type EditedAbility = (identity: Identity) => AnyAbility;

const packages: Record<string, object> = {
  "@casl/ability": casl,
  "@ucast/core": ucastCore,
  "@ucast/js": ucastJs,
  "@ucast/mongo": ucastMongo,
  "@ucast/mongo2js": ucastMongo2js,
};

const blockedGlobals = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "WebSocketStream",
  "EventSource",
  "sendBeacon",
  "document",
  "window",
  "location",
  "history",
  "navigator",
  "globalThis",
  "self",
  "top",
  "parent",
  "frames",
  "opener",
  "open",
  "Worker",
  "SharedWorker",
  "ServiceWorker",
  "importScripts",
  "Image",
  "Audio",
  "RTCPeerConnection",
  "webkitRTCPeerConnection",
  "WebTransport",
  "Notification",
  "caches",
  "indexedDB",
  "localStorage",
  "sessionStorage",
  "eval",
  "Function",
  "setTimeout",
  "setInterval",
  "requestAnimationFrame",
];

function blockedGlobal(name: string) {
  function blocked(): never {
    throw new Error(`“${name}” is unavailable in ability definitions.`);
  }
  return new Proxy(blocked, {
    get: blocked,
    set: blocked,
    apply: blocked,
    construct: blocked,
    defineProperty: blocked,
    deleteProperty: blocked,
    setPrototypeOf: blocked,
  });
}

export function compileEditedAbility(source: string, scenario: ScenarioId): EditedAbility {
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

  const requirePackage = (name: string) => {
    if (!Object.hasOwn(packages, name))
      throw new Error("Only named imports from supported CASL and UCAST packages are available.");
    return packages[name];
  };
  const bindings = new Map<string, unknown>([
    ...Object.entries(casl),
    ["require", requirePackage],
    ["exports", Object.create(null)],
    ...blockedGlobals.map(name => [name, blockedGlobal(name)] as const),
  ]);
  const define = new Function(...bindings.keys(), `return (function () {
    "use strict";
    ${transpiled.outputText}
    return typeof rulesFor === "function" ? rulesFor
      : typeof ${scenario} === "function" ? ${scenario} : undefined;
  })();`)(...bindings.values()) as EditedAbility | undefined;
  if (typeof define !== "function")
    throw new Error("Keep the exported function named rulesFor.");
  return (identity) => {
    const ability = define(structuredClone(identity));
    if (!ability || typeof ability.can !== "function" || !Array.isArray(ability.rules))
      throw new Error("The ability definition must return a CASL ability.");
    return ability;
  };
}
