import type { Identity, RelationshipMode, ScenarioId } from '../../app/domain';
import { compileEditedAbility } from '../../auth/edited-ability';
import type { findScenario } from '../../scenarios';

export class AbilityPolicy {
  #compiled?: { source: string; scenario: ScenarioId; define: ReturnType<typeof compileEditedAbility> };

  resolve(scenario: NonNullable<ReturnType<typeof findScenario>>, user: Identity, mode: RelationshipMode, edited: string | null) {
    if (!edited) return scenario.ability(user, mode);
    if (this.#compiled?.source !== edited || this.#compiled.scenario !== scenario.id) {
      this.#compiled = { source: edited, scenario: scenario.id, define: compileEditedAbility(edited, scenario.id) };
    }
    return this.#compiled.define(user, mode);
  }
}
