import { resultValue } from "./result-value.ts";
import { describe, expect, it } from "vitest";
import { parseTableMetadata } from "../src/api/domain/parseTableMetadata.ts";
import type { EntityTypeMetadata } from "../src/app/domain.ts";

describe(parseTableMetadata.name, () => {
  it("resolves distinct constraints on the same table and honors SQL identifier case and escapes", () => {
    const entityTypes = entities("Description @embed(CHILDREN via FIRST_FK as MEMBERS, children via second_fk as \"otherMembers\", \"Quoted\"\"Child\" via \"Quoted\"\"FK\" as \"Mixed Alias\") more text");
    resultValue(parseTableMetadata(entityTypes));
    expect(entityTypes[0].embeddings).toEqual([
      { field: "members", entityTypeName: "Child", table: "children", foreignKeys: [1] },
      { field: "otherMembers", entityTypeName: "Child", table: "children", foreignKeys: [2] },
      { field: "Mixed Alias", entityTypeName: "Quoted", table: "Quoted\"Child", foreignKeys: [3] },
    ]);
    expect(entityTypes[1].embeddings).toEqual([]);
  });

  it.each([
    "@embed()",
    "@embed(children)",
    "@embed(children via first_fk as members,)",
    "@embed(children via first_fk as members",
    "@embed children via first_fk as members)",
    "@embed(missing via first_fk as members)",
    "@embed(children via missing_fk as members)",
    "@embed(children via wrong_parent_fk as members)",
    "@embed(children via wrong_schema_fk as members)",
    "@embed(children via first_fk as members, children via first_fk as other)",
    "@embed(children via first_fk as members, children via second_fk as members)",
    "@embed(children via first_fk as id)",
    "@embed(children via first_fk as \"$permissions\")",
    "@embed(children via first_fk as members) @embed(children via second_fk as other)",
  ])("rejects invalid declarations with parent and entry diagnostics: %s", (comment) => {
    expect(parseTableMetadata(entities(comment))).toMatchObject({ ok: false, error: { code: "invalid_embedding_declaration", details: { table: "parents" }, message: expect.stringMatching(/Invalid @embed on parents:/) } });
  });

  it.each([
    "@embed(children as members)",
    "@embed(\"Quoted\"\"Child\" as members)",
  ])("requires a selector in legacy declarations: %s", (comment) => {
    expect(parseTableMetadata(entities(comment))).toMatchObject({
      ok: false,
      error: { code: "invalid_embedding_declaration", details: { table: "parents" }, message: expect.stringContaining("child_table via foreign_key_constraint as alias") },
    });
  });

  it("leaves unannotated parents without embedded collections", () => {
    const entityTypes = entities("Description only");
    resultValue(parseTableMetadata(entityTypes));
    expect(entityTypes[0].embeddings).toEqual([]);
  });

  it("allows declaration markers inside quoted identifiers", () => {
    const entityTypes = entities("@embed(children via first_fk as \"@embed\")");
    resultValue(parseTableMetadata(entityTypes));
    expect(entityTypes[0].embeddings?.[0].field).toBe("@embed");
  });
});

function entities(comment: string): EntityTypeMetadata[] {
  return [
    { name: "Parent", table: "parents", comment, key: ["id"], columns: [{ name: "id", type: { kind: "text" }, notNull: true, primaryKey: 1, defaultValue: null }], foreignKeys: [] },
    { name: "Child", table: "children", key: ["id"], columns: [], foreignKeys: [
      { id: 1, name: "first_fk", columns: ["parent"], target: "parents", targetSchema: "public", targetColumns: ["id"], unique: false },
      { id: 2, name: "second_fk", columns: ["tenant", "otherParent"], target: "parents", targetSchema: "public", targetColumns: ["tenant", "id"], unique: false },
      { id: 4, name: "wrong_parent_fk", columns: ["owner"], target: "users", targetSchema: "public", targetColumns: ["id"], unique: false },
      { id: 5, name: "wrong_schema_fk", columns: ["external"], target: "parents", targetSchema: "other", targetColumns: ["id"], unique: false },
    ] },
    { name: "Quoted", table: "Quoted\"Child", key: ["id"], columns: [], foreignKeys: [
      { id: 3, name: "Quoted\"FK", columns: ["parent"], target: "parents", targetSchema: "public", targetColumns: ["id"], unique: false },
    ] },
  ];
}
