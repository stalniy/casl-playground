import type { AnyAbility } from "@casl/ability";
import type { Identity, Scenario } from "../../app/domain";
import type { DataModel } from "../db/model";
import { compileAbilitySource } from "../../auth/compile-ability-source";

export class SessionCache {
  model?: DataModel;
  readonly #abilityFactories = new Map<Scenario["id"], {
    source: string | null;
    createAbility: CreateAbility | undefined;
  }>();

  hasAbilityFactory(scenarioId: Scenario["id"]) {
    return this.#abilityFactories.has(scenarioId);
  }

  abilityFor(scenario: Scenario): CreateAbility {
    const entry = this.#abilityFactories.get(scenario.id);
    return entry?.createAbility ?? scenario.ability;
  }

  setCreateAbility(scenarioId: Scenario["id"], createAbilitySource: string | null): void {
    this.#abilityFactories.set(scenarioId, {
      source: createAbilitySource,
      createAbility: createAbilitySource === null
        ? undefined
        : compileAbilitySource(createAbilitySource),
    });
  }

  sourceFor(scenarioId: Scenario["id"]): string | null {
    return this.#abilityFactories.get(scenarioId)?.source ?? null;
  }
}

type CreateAbility = (user: Identity) => AnyAbility;
