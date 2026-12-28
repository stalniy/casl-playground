import { css } from "lit";
import { MonacoEditor } from "./monaco-editor";

export class SchemaEditor extends MonacoEditor {
  static properties = {
    ...MonacoEditor.properties,
    language: { type: String },
    readonlySql: { type: String },
  };

  static styles = [...MonacoEditor.styles, css`
    .mount {
      height: 16rem;
      overflow: hidden
    }
  `];

  language = "sql";
  readonlySql = "";

  private get sqlPrefix() {
    return this.language === "sql" && this.readonlySql
      ? `${this.readonlySql.trimEnd()}\n`
      : "";
  }

  protected inputEvent = "schema-input";
  protected get editorLabel() {
    return `${this.language.toUpperCase()} editor`;
  }

  protected displayValue() {
    return this.sqlPrefix + this.value;
  }

  protected inputValue(value: string) {
    return value.slice(this.sqlPrefix.length);
  }

  protected lockedLines() {
    return this.sqlPrefix ? this.sqlPrefix.trimEnd().split("\n").map((_, index) => index + 1) : [];
  }
}

if (!customElements.get("casl-schema-editor"))
  customElements.define("casl-schema-editor", SchemaEditor);
