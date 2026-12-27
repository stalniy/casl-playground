import { html } from "lit";
import { describe, expect, it } from "vitest";
import { Range } from "monaco-editor/editor/editor.api.js";
import { SchemaEditor } from "../../src/components/playground/schema-editor";
import { setupEditor } from "./setup-editor";

const readonlySql = "CREATE TABLE users (\n  id TEXT PRIMARY KEY\n);";
const sql = "CREATE TABLE workspaces (id TEXT PRIMARY KEY);";

describe(SchemaEditor.name, () => {
  it("protects the built-in users definition and emits only editable SQL", async () => {
    using fixture = await setup(sql, readonlySql);
    const { element, model } = fixture;
    const inputs: string[] = [];
    element.addEventListener("schema-input", event =>
      inputs.push((event as CustomEvent<string>).detail));
    expect(model.getValue()).toBe(`${readonlySql}\n${sql}`);
    const before = model.getValue();
    model.applyEdits([{ range: new Range(1, 1, 2, 1), text: "changed\n" }]);
    expect(model.getValue()).toBe(before);
    expect(inputs).toEqual([]);
    const lastLine = model.getLineCount();
    model.applyEdits([{ range: new Range(lastLine, 1, lastLine, 1), text: "-- editable\n" }]);
    expect(element.value).toBe(`-- editable\n${sql}`);
    expect(inputs).toEqual([`-- editable\n${sql}`]);
    expect(element.value).not.toContain("CREATE TABLE users");
  });

  it("allows the first editable line and preserves the cursor after rejected edits", async () => {
    using fixture = await setup(sql, readonlySql);
    const { editor, model, element } = fixture;
    const lineNumber = model.getLinesContent().findIndex(line => line.startsWith(sql)) + 1;
    editor.setPosition({ lineNumber, column: 1 });
    editor.focus();
    editor.trigger("test", "type", { text: "-- first editable line" });
    expect(element.value).toBe(`-- first editable line${sql}`);
    const before = model.getValue();
    editor.setPosition({ lineNumber: 2, column: 4 });
    editor.trigger("test", "type", { text: "x" });
    expect(model.getValue()).toBe(before);
    expect(editor.getPosition()).toMatchObject({ lineNumber: 2, column: 4 });
  });

  it("updates the readonly prefix and protected lines when API SQL changes", async () => {
    using fixture = await setup(sql);
    const { element, model } = fixture;
    expect(model.getValue()).toBe(sql);
    const schema = element as SchemaEditor;
    schema.readonlySql = readonlySql;
    await schema.updateComplete;
    expect(model.getValue()).toBe(`${readonlySql}\n${sql}`);
    model.applyEdits([{ range: new Range(3, 1, 3, 1), text: "changed" }]);
    expect(model.getValue()).toBe(`${readonlySql}\n${sql}`);
    schema.readonlySql = "";
    await schema.updateComplete;
    expect(model.getValue()).toBe(sql);
    model.applyEdits([{ range: new Range(1, 1, 1, 1), text: "-- editable\n" }]);
    expect(element.value).toBe(`-- editable\n${sql}`);
  });
});

function setup(value: string, readonlySql = "") {
  return setupEditor(html`<casl-schema-editor
      .value=${value}
      .readonlySql=${readonlySql}
      theme="light"
    ></casl-schema-editor>`, "casl-schema-editor", "sql");
}
