import { MonacoEditor } from "./monaco-editor.ts";
import { abilityTypes } from "./ability-types.ts";
import type { EntitySchema, EntityTypeMetadata, ScenarioId } from "../../app/domain.ts";

export class AbilityEditor extends MonacoEditor {
  static properties = {
    ...MonacoEditor.properties,
    applied: { type: String },
    entities: { attribute: false },
    rootEntityTypes: { attribute: false },
    scenario: { type: String },
  };

  applied = "";
  entities: EntityTypeMetadata[] = [];
  rootEntityTypes: EntityTypeMetadata[] = [];
  scenario: ScenarioId = "abac";
  language = "typescript";
  protected inputEvent = "ability-input";
  protected editorLabel = "Ability definition editor";
  protected fallbackValue() {
    return this.applied;
  }

  protected declarations() {
    return abilityTypes(this, this.scenario);
  }

  validationFor(source: string, schema: EntitySchema, scenario: ScenarioId) {
    return this.typeScriptValidation(source, abilityTypes(schema, scenario));
  }
}

if (!customElements.get("casl-ability-editor"))
  customElements.define("casl-ability-editor", AbilityEditor);

declare global {
  interface HTMLElementTagNameMap {
    "casl-ability-editor": AbilityEditor;
  }
}
