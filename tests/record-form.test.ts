import { describe, expect, it } from "vitest";
import type { Column, ColumnType, EntityTypeMetadata } from "../src/app/domain.ts";
import { RecordForm, fieldName } from "../src/ui/pm-app/record-form.ts";

describe(RecordForm.name, () => {
  const column = (name: string, type: ColumnType = { kind: "text" }): Column => ({
    name,
    type,
    notNull: false,
    primaryKey: 0,
    defaultValue: null,
  });
  const parent: EntityTypeMetadata = {
    name: "Team",
    table: "teams",
    key: ["tenant", "code"],
    columns: [column("tenant"), column("code")],
    foreignKeys: [],
    embeddings: [{ field: "members", entityTypeName: "Member", table: "members", foreignKeys: [1] }],
  };
  const child: EntityTypeMetadata = {
    name: "Member",
    table: "members",
    key: ["id"],
    columns: [column("id"), column("tenant"), column("team"), column("score", { kind: "integer", bits: 32 })],
    foreignKeys: [{ id: 1, name: "members_team_fkey", targetSchema: "public", columns: ["tenant", "team"], target: "teams", targetColumns: ["tenant", "code"], unique: false }],
    embeddings: [{ field: "team", entityTypeName: "Team", table: "teams", foreignKeys: [2] }],
  };
  const entities: EntityTypeMetadata[] = [
    { ...parent, foreignKeys: [{ id: 2, name: "teams_lead_fkey", targetSchema: "public", columns: ["lead"], target: "members", targetColumns: ["id"], unique: false }] },
    child,
  ];
  const key = { tenant: "a", code: "one" };
  const row = {
    ...key,
    members: [
      { id: "included", tenant: "a", team: "one", score: 1 },
      { id: "other-tenant", tenant: "b", team: "one", score: 2 },
      { id: "other-team", tenant: "a", team: "two", score: 3 },
    ],
  };

  it("matches every column of a reference and stops embedding cycles for existing and added rows", () => {
    const form = new RecordForm(entities, entities[0], row);
    const section = form.root.sections[0];
    expect(section.nodes.map(node => node.row?.id)).toEqual(["included"]);
    expect(section.nodes[0].sections).toEqual([]);
    form.add(form.root, section);
    expect(section.nodes[1].sections).toEqual([]);
    expect(section.nodes[1].parent).toBe(form.root);
    expect(section.nodes[1].id).not.toBe(section.nodes[0].id);
  });

  it("retains embedded records when either side of a composite relationship key is omitted", () => {
    const form = new RecordForm(entities, entities[0], {
      tenant: "a",
      members: [
        { score: 1 },
        { tenant: "a", team: "one", score: 2 },
        { tenant: "b", team: "one", score: 3 },
      ],
    });
    expect(form.root.sections[0].nodes.map(node => node.row?.score)).toEqual([1, 2]);
  });

  it("preserves restricted references and sends only changed values beneath an unchanged parent", () => {
    const form = new RecordForm(entities, entities[0], row);
    const member = form.root.sections[0].nodes[0];
    const data = new FormData();
    data.set("tenant", "a");
    data.set("code", "one");
    data.set(fieldName(member, "fk:1"), "__preserve");
    data.set(fieldName(member, "score"), "4");
    expect(form.draft(data)).toEqual({
      action: "update",
      key,
      children: [{ field: "members", foreignKey: 1, operations: [{
        action: "update",
        key: { id: "included" },
        data: { score: 4 },
        children: [],
      }] }],
    });
  });

  it("serializes explicit primary key values as data when creating records", () => {
    const form = new RecordForm(entities, entities[0]);
    const data = new FormData();
    data.set("tenant", "a");
    data.set("code", "one");
    const section = form.root.sections[0];
    form.add(form.root, section);
    data.set(fieldName(section.nodes[0], "id"), "new-member");
    expect(form.draft(data)).toEqual({
      action: "create",
      data: key,
      children: [{ field: "members", foreignKey: 1, operations: [{
        action: "create",
        data: { id: "new-member" },
        children: [],
      }] }],
    });
  });

  it("serializes array fields and preserves invalid numeric input for validation", () => {
    const entity: EntityTypeMetadata = {
      ...parent,
      columns: [...parent.columns, column("scores", { kind: "array", element: { kind: "integer", bits: 32 } }), column("ratio", { kind: "float" }), column("payload", { kind: "json" })],
      embeddings: [],
    };
    const form = new RecordForm([entity], entity, {
      ...row,
      scores: [1],
      ratio: 1.5,
      payload: { label: "original" },
    });
    const data = new FormData();
    data.set("scores", "[1,2]");
    data.set("ratio", "invalid");
    data.set("payload", JSON.stringify({ label: "original" }));
    expect(form.draft(data).data).toEqual({ scores: [1, 2], ratio: "invalid" });
  });

  it("omits discarded new children and sends explicit deletes for removed existing children", () => {
    const form = new RecordForm(entities, entities[0], row);
    const section = form.root.sections[0];
    form.add(form.root, section);
    section.nodes.forEach((node) => {
      node.removed = true;
    });
    expect(form.draft(new FormData()).children).toEqual([{
      field: "members",
      foreignKey: 1,
      operations: [{ action: "delete", key: { id: "included" } }],
    }]);
  });
});
