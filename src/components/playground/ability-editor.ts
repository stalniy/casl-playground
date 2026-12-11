import { css } from "lit";
import { MonacoEditor } from "./monaco-editor";

export class AbilityEditor extends MonacoEditor {
  static properties = { ...MonacoEditor.properties, applied: { type: String } };
  static styles = [...MonacoEditor.styles, css`
    .mount {
      height: 22rem;
      min-height: 12rem
    }
  `];

  applied = "";
  language = "typescript";
  protected inputEvent = "ability-input";
  protected editorLabel = "Ability definition editor";
  protected fallbackValue() { return this.applied; }
}

if (!customElements.get("casl-ability-editor"))
  customElements.define("casl-ability-editor", AbilityEditor);
