import type { Scenario } from "../../app/domain";
import { compileAbilitySource, type CreateAppAbility } from "./compileAbilitySource";
import { defaultAbilitySource } from "./defaultAbilitySource";

export class SessionCache {
  readonly #abilityFactories = new Map<Scenario["id"], {
    source: string | null;
    createAbility: CreateAppAbility;
  }>();

  clear() {
    this.#abilityFactories.clear();
  }

  hasAbilityFactory(scenarioId: Scenario["id"]) {
    return this.#abilityFactories.has(scenarioId);
  }

  abilityFor(scenario: Scenario): CreateAppAbility {
    const entry = this.#abilityFactories.get(scenario.id);
    return entry?.createAbility ?? compileAbilitySource(scenario.abilitySource);
  }

  setCreateAbility(scenarioId: Scenario["id"], createAbilitySource: string | null): void {
    this.#abilityFactories.set(scenarioId, {
      source: createAbilitySource,
      createAbility: compileAbilitySource(createAbilitySource ?? defaultAbilitySource(scenarioId)),
    });
  }

  sourceFor(scenarioId: Scenario["id"]): string | null {
    return this.#abilityFactories.get(scenarioId)?.source ?? null;
  }
}
