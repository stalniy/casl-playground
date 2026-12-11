import { describe, expect, it } from "vitest";
import type { Column, Entity } from "../src/api/db/model";
import { RecordForm, fieldName } from "../src/components/pm-app/record-form";

describe(RecordForm.name, () => {
  const column = (name: string, type = "text"): Column => ({
    name,
    type,
    notNull: false,
    primaryKey: 0,
    defaultValue: null,
  });
  const parent: Entity = {
    name: "Team",
    table: "teams",
    key: ["tenant", "code"],
    columns: [column("tenant"), column("code")],
    foreignKeys: [],
    embeddings: [{ field: "members", table: "members", foreignKeys: [1] }],
  };
  const child: Entity = {
    name: "Member",
    table: "members",
    key: ["id"],
    columns: [column("id"), column("tenant"), column("team"), column("score", "integer")],
    foreignKeys: [{ id: 1, columns: ["tenant", "team"], target: "teams", targetColumns: ["tenant", "code"], unique: false }],
    embeddings: [{ field: "team", table: "teams", foreignKeys: [2] }],
  };
  const entities: Entity[] = [
    { ...parent, foreignKeys: [{ id: 2, columns: ["lead"], target: "members", targetColumns: ["id"], unique: false }] },
    child,
  ];
  const row = { tenant: "a", code: "one" };
  const records = {
    members: [
      { id: "included", tenant: "a", team: "one", score: 1 },
      { id: "other-tenant", tenant: "b", team: "one", score: 2 },
      { id: "other-team", tenant: "a", team: "two", score: 3 },
    ],
  };

  it("matches every column of a reference and stops embedding cycles for existing and added rows", () => {
    const form = new RecordForm(entities, records, entities[0], row);
    const section = form.root.sections[0];
    expect(section.nodes.map(node => node.row?.id)).toEqual(["included"]);
    expect(section.nodes[0].sections).toEqual([]);
    form.add(form.root, section);
    expect(section.nodes[1].sections).toEqual([]);
    expect(section.nodes[1].parent).toBe(form.root);
    expect(section.nodes[1].id).not.toBe(section.nodes[0].id);
  });

  it("preserves restricted references and sends only changed values beneath an unchanged parent", () => {
    const form = new RecordForm(entities, records, entities[0], row);
    const member = form.root.sections[0].nodes[0];
    const data = new FormData();
    data.set("tenant", "a");
    data.set("code", "one");
    data.set(fieldName(member, "fk:1"), "__preserve");
    data.set(fieldName(member, "score"), "4");
    expect(form.draft(data)).toEqual({
      action: "update",
      key: row,
      children: [{ field: "members", foreignKey: 1, operations: [{
        action: "update",
        key: { id: "included" },
        data: { score: 4 },
        children: [],
      }] }],
    });
  });

  it("omits discarded new children and sends explicit deletes for removed existing children", () => {
    const form = new RecordForm(entities, records, entities[0], row);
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
