import { css } from "lit";
import { MonacoEditor } from "./monaco-editor";
import { abilityTypes } from "../../auth/ability-types";
import type { Entity } from "../../api/db/model";
import type { ScenarioId } from "../../app/domain";

export class AbilityEditor extends MonacoEditor {
  static properties = {
    ...MonacoEditor.properties,
    applied: { type: String },
    entities: { attribute: false },
    scenario: { type: String },
  };

  static styles = [...MonacoEditor.styles, css`
    .mount {
      height: 22rem;
      min-height: 12rem
    }
  `];

  applied = "";
  entities: Entity[] = [];
  scenario: ScenarioId = "abac";
  language = "typescript";
  protected inputEvent = "ability-input";
  protected editorLabel = "Ability definition editor";
  protected fallbackValue() { return this.applied; }
  protected declarations() { return abilityTypes(this.entities, this.scenario); }
}

if (!customElements.get("casl-ability-editor"))
  customElements.define("casl-ability-editor", AbilityEditor);
