import type { Identity } from "../../app/domain";
import { compileEditedAbility } from "../../auth/edited-ability";
import type { findScenario } from "../../scenarios";

export class AbilityPolicy {
  #compiled?: {
    source: string;
    define: ReturnType<typeof compileEditedAbility>;
  };

  resolve(
    scenario: NonNullable<ReturnType<typeof findScenario>>,
    user: Identity,
    edited: string | null,
  ) {
    if (!edited) return scenario.ability(user);
    if (this.#compiled?.source !== edited) {
      this.#compiled = {
        source: edited,
        define: compileEditedAbility(edited),
      };
    }
    return this.#compiled.define(user);
  }
}
