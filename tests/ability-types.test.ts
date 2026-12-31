import { resultValue } from "./result-value";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ts from "typescript";
import { resolve } from "node:path";
import type { DbConnection } from "../src/api/infra/db/createDbAdapter";
import { abilityTypes } from "../src/ui/playground/ability-types";
import { getDefaultAbilitySource as defaultAbilitySource } from "../src/api/app/services/PolicyService";
import { createPostgresDb } from "./postgres-db";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import { EntitySchemaRepository } from "../src/api/infra/repositories/EntitySchemaRepository";
import type { ColumnType, EntitySchema } from "../src/app/domain";
import { scenarios } from "../src/app/scenarios";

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

describe(abilityTypes.name, () => {
  let db: DbConnection;
  let schema: EntitySchema;
  beforeAll(async () => {
    db = resultValue(await createPostgresDb(DEFAULT_SCHEMA_SQL, defaultSeeds));
    schema = (resultValue(await new EntitySchemaRepository(db).findEntitySchema())).toJSON();
  });
  afterAll(async () => {
    await db?.close();
  });

  it.each(scenarios)("type checks the $id starter against the current schema", ({ id }) => {
    expect(check(defaultAbilitySource(id), abilityTypes(schema, id))).toEqual([]);
  });

  it("excludes embedded entities as subjects while retaining nested condition types", () => {
    const source = defaultAbilitySource("rebac");
    expect(check(source.replace("can(\"read\", \"Project\",", "can(\"read\", \"ProjectMembership\","), abilityTypes(schema, "rebac"))).not.toEqual([]);
    expect(check(defaultAbilitySource("claims").replace("can(\"read:project\");", "can(\"read:projectmembership\");"), abilityTypes(schema, "claims"))).not.toEqual([]);
  });

  it("types nested relation conditions and rejects invalid relation fields", () => {
    const source = defaultAbilitySource("rebac");
    const edited = source.replace(/\$elemMatch:\s*\{\s*userId:/, "$elemMatch: { typo:");
    expect(check(edited, abilityTypes(schema, "rebac"))).not.toEqual([]);
  });

  it("uses the declared embedded field name for nested record types", () => {
    const source = `import type { Project, ProjectMembership, Workspace } from './schema';
const members: Project['members'] = [] as ProjectMembership[];
const projects: Workspace['projects'] = [] as Project[];
// @ts-expect-error
type TableName = Project['project_memberships'];
// @ts-expect-error
type ShortName = Project['memberships'];`;
    expect(check(source, abilityTypes(schema, "rebac"))).toEqual([]);
  });

  it("updates nested condition types when an embedded field is renamed", () => {
    const project = schema.entities.find(entity => entity.name === "Project")!;
    const renamed = {
      ...project,
      embeddings: [{ ...project.embeddings![0], field: "team-members" }],
    };
    const entities = schema.entities.map(entity => entity === project ? renamed : entity);
    const declarations = abilityTypes({ ...schema, entities }, "rebac");
    const source = defaultAbilitySource("rebac").replace("members:", "\"team-members\":");
    expect(check(source, declarations)).toEqual([]);
    expect(check(defaultAbilitySource("rebac"), declarations)).not.toEqual([]);
  });

  it("types nested conditions for incoming relationships without an embedding", () => {
    const source = defaultAbilitySource("rebac").replace(
      "can(\"read\", \"User\", { tenantId: user.tenantId });",
      "can(\"read\", \"User\", { project_memberships: { $elemMatch: { role: \"projectAdmin\" } } });",
    );
    expect(check(source, abilityTypes(schema, "rebac"))).toEqual([]);
    expect(check(
      source.replace("$elemMatch: { role:", "$elemMatch: { typo:"),
      abilityTypes(schema, "rebac"),
    )).not.toEqual([]);
  });

  it("represents nullable fields, enums, numbers, booleans and quoted field names", () => {
    const project = schema.entities.find(entity => entity.name === "Project")!;
    const extra = (name: string, type: ColumnType, notNull: boolean) => ({
      name,
      type,
      notNull,
      primaryKey: 0,
      defaultValue: null,
    });
    const updated = schema.entities.map(entity => entity === project
      ? {
          ...entity,
          columns: [
            ...entity.columns,
            extra("budget", { kind: "decimal", precision: 10, scale: 2 }, true),
            extra("is-public", { kind: "boolean" }, false),
            extra("scores", { kind: "array", element: { kind: "integer", bits: 32 } }, true),
          ],
        }
      : entity);
    const source = `import type { Project } from './schema';
const budget: Project['budget'] = 10;
const publicFlag: Project['is-public'] = null;
const active: Project['is-public'] = true;
const scores: Project['scores'] = [1, 2];
const status: Project['status'] = 'active';`;
    expect(check(source, abilityTypes({ ...schema, entities: updated }, "abac"))).toEqual([]);
    expect(check(source.replace("= 10", "= 'ten'"), abilityTypes({ ...schema, entities: updated }, "abac")))
      .not.toEqual([]);
    expect(check(source.replace("'active'", "'unknown'"), abilityTypes({ ...schema, entities: updated }, "abac")))
      .not.toEqual([]);
    expect(check(source.replace("[1, 2]", "['one']"), abilityTypes({ ...schema, entities: updated }, "abac")))
      .not.toEqual([]);
  });
});
