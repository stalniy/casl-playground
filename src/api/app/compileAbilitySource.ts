import * as casl from "@casl/ability";
import type { AnyAbility } from "@casl/ability";
import * as ucastCore from "@ucast/core";
import * as ucastJs from "@ucast/js";
import * as ucastMongo from "@ucast/mongo";
import * as ucastSql from "@ucast/sql";
import * as ucastMongo2js from "@ucast/mongo2js";
import { transform as transformTs } from "sucrase";
import "ses";
import type { Identity } from "../../app/domain";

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
  "@ucast/sql": { ...ucastSql },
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

  const transpiled = transformTs(source, {
    transforms: ["typescript", "imports"],
    disableESTransforms: true,
    enableLegacyTypeScriptModuleInterop: true,
  });

  const define = isolatedJSEnv.evaluate(`
    const exports = Object.create(null);
    ${transpiled.code}
    exports.defineAbility;
  `);

  if (typeof define !== "function") {
    throw new Error("Keep the exported function named defineAbility.");
  }

  return (identity) => {
    const ability = define(structuredClone(identity));
    if (!(ability instanceof casl.Ability)) {
      throw new Error("The ability definition must return a CASL ability.");
    }
    return ability;
  };
}
