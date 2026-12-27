import { resultValue } from "./result-value";
import { describe, expect, it } from "vitest";
import { parseTableMetadata } from "../src/api/infrastructure/db/parseTableMetadata";
import type { EntityType } from "../src/app/domain";

describe(parseTableMetadata.name, () => {
  function entities(comment: string): EntityType[] {
    return [
      { name: "Parent", table: "parents", comment, key: ["id"], columns: [{ name: "id", type: "text", notNull: true, primaryKey: 1, defaultValue: null, enumValues: null }], foreignKeys: [] },
      { name: "Child", table: "children", key: ["id"], columns: [], foreignKeys: [
        { id: 1, columns: ["parent"], target: "parents", targetColumns: ["id"], unique: false },
        { id: 2, columns: ["otherParent"], target: "parents", targetColumns: ["id"], unique: false },
      ] },
      { name: "Quoted", table: "Quoted\"Child", key: ["id"], columns: [], foreignKeys: [
        { id: 3, columns: ["parent"], target: "parents", targetColumns: ["id"], unique: false },
      ] },
    ];
  }

  it("resolves only declared embeddings with SQL identifier case and escape rules", () => {
    const model = entities("Description @embed(CHILDREN as MEMBERS, \"Quoted\"\"Child\" as \"Mixed Alias\") more text");
    resultValue(parseTableMetadata(model));
    expect(model[0].embeddings).toEqual([
      { field: "members", entityTypeName: "Child", table: "children", foreignKeys: [1, 2] },
      { field: "Mixed Alias", entityTypeName: "Quoted", table: "Quoted\"Child", foreignKeys: [3] },
    ]);
    expect(model[1].embeddings).toEqual([]);
  });

  it.each([
    "@embed()",
    "@embed(children)",
    "@embed(children as members,)",
    "@embed(children as members",
    "@embed children as members)",
    "@embed(missing as members)",
    "@embed(playground_model as members)",
    "@embed(children as members, children as other)",
    "@embed(children as members, \"Quoted\"\"Child\" as members)",
    "@embed(children as id)",
    "@embed(children as \"$permissions\")",
    "@embed(children as members) @embed(children as other)",
    "@embed(parents as members)",
  ])("rejects invalid declarations with parent and entry diagnostics: %s", (comment) => {
    expect(parseTableMetadata(entities(comment))).toMatchObject({ ok: false, error: { kind: "invalid", message: expect.stringMatching(/Invalid @embed on parents:/) } });
  });

  it("leaves unannotated parents without embedded collections", () => {
    const model = entities("Description only");
    resultValue(parseTableMetadata(model));
    expect(model[0].embeddings).toEqual([]);
  });

  it("allows declaration markers inside quoted identifiers", () => {
    const model = entities("@embed(children as \"@embed\")");
    resultValue(parseTableMetadata(model));
    expect(model[0].embeddings?.[0].field).toBe("@embed");
  });
});
