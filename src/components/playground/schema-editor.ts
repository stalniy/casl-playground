import { css } from "lit";
import { userSql } from "../../api/db/model";
import { MonacoEditor } from "./monaco-editor";

const sqlPrefix = `-- built-in users table is read-only.\n${userSql}\n-- end of readonly definition\n`;

export class SchemaEditor extends MonacoEditor {
  static properties = { ...MonacoEditor.properties, language: { type: String } };
  static styles = [...MonacoEditor.styles, css`
    .mount {
      height: 16rem;
      overflow: hidden
    }
  `];

  language = "sql";
  protected inputEvent = "schema-input";
  protected get editorLabel() { return `${this.language.toUpperCase()} editor`; }

  protected displayValue() {
    return this.language === "sql" ? sqlPrefix + this.value : this.value;
  }

  protected inputValue(value: string) {
    return this.language === "sql" ? value.slice(sqlPrefix.length) : value;
  }

  protected lockedLines() {
    return this.language === "sql" ? sqlPrefix.trimEnd().split("\n").map((_, index) => index + 1) : [];
  }
}

if (!customElements.get("casl-schema-editor"))
  customElements.define("casl-schema-editor", SchemaEditor);
