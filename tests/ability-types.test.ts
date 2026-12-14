import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ts from "typescript";
import { resolve } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { abilityTypes } from "../src/auth/ability-types";
import { abilitySource } from "../src/components/playground/source";
import { createPostgresCandidate, postgresDefaultSql } from "../src/api/db/postgres-schema";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
import { introspectPostgres } from "../src/api/db/postgres-model";
import type { Entity } from "../src/api/db/model";
import { scenarios } from "../src/scenarios";

function check(source: string, declarations: string) {
  const files = new Map([
    [resolve("__ability_type_test.ts"), source],
    [resolve("schema.d.ts"), declarations],
  ]);
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  host.readFile = path => files.get(path) ?? read(path);
  host.fileExists = path => files.has(path) || exists(path);
  const program = ts.createProgram([...files.keys()], options, host);
  return ts.getPreEmitDiagnostics(program).map(diagnostic =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
}

describe(abilityTypes, () => {
  let db: PGlite;
  let entities: Entity[];
  beforeAll(async () => {
    db = await createPostgresCandidate(postgresDefaultSql, defaultSeeds);
    entities = (await introspectPostgres(db)).entities;
  });
  afterAll(async () => {
    await db?.close();
  });

  it.each(scenarios)("type checks the $id starter against the current schema", ({ id }) => {
    expect(check(abilitySource(id), abilityTypes(entities, id))).toEqual([]);
  });

  it("types nested relation conditions and rejects invalid relation fields", () => {
    const source = abilitySource("rebac");
    expect(check(source.replace("$elemMatch: { userId:", "$elemMatch: { typo:"), abilityTypes(entities, "rebac"))).not.toEqual([]);
  });

  it("represents nullable fields, enums, numbers, booleans and quoted field names", () => {
    const project = entities.find(entity => entity.name === "Project")!;
    const extra = (name: string, type: string, notNull: boolean) => ({
      name,
      type,
      notNull,
      primaryKey: 0,
      defaultValue: null,
    });
    const updated = entities.map(entity => entity === project
      ? {
          ...entity,
          columns: [...entity.columns, extra("budget", "numeric(10,2)", true), extra("is-public", "boolean", false)],
        }
      : entity);
    const source = `import type { Project } from './schema';
const budget: Project['budget'] = 10;
const publicFlag: Project['is-public'] = null;
const active: Project['is-public'] = true;
const status: Project['status'] = 'active';`;
    expect(check(source, abilityTypes(updated, "abac"))).toEqual([]);
    expect(check(source.replace("= 10", "= 'ten'"), abilityTypes(updated, "abac")))
      .not.toEqual([]);
    expect(check(source.replace("'active'", "'unknown'"), abilityTypes(updated, "abac")))
      .not.toEqual([]);
  });
});
