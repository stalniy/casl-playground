import type { ScenarioId } from "../../../app/domain";
import { findScenario } from "../../../app/scenarios";
import { failure, success } from "../../domain/result";
import type { PolicyRepository } from "../../infra/repositories/PolicyRepository";
import { compileAbilitySource } from "../compileAbilitySource";
import type { SessionStore } from "../../infra/SessionStore";
import type { SessionStoreValues } from "../SessionStoreValues";

export type PolicyStoreValues = Pick<SessionStoreValues, "policySources" | "abilityFactories">;

export class PolicyService {
  readonly #repository: PolicyRepository;
  readonly #store: SessionStore<PolicyStoreValues>;

  constructor(repository: PolicyRepository, store: SessionStore<PolicyStoreValues>) {
    this.#repository = repository;
    this.#store = store;
  }

  async load(scenarioId: ScenarioId) {
    let savedSource = this.#store.get("policySources", scenarioId);
    if (savedSource === undefined) {
      savedSource = await this.#repository.findSource(scenarioId);
      this.#store.set("policySources", scenarioId, savedSource);
    }
    const source = savedSource ?? getDefaultAbilitySource(scenarioId);
    return {
      source,
      isDefault: savedSource === null,
      createAbility: this.#factoryFor(source),
    };
  }

  #factoryFor(source: string) {
    let factory = this.#store.get("abilityFactories", source);
    if (!factory) {
      factory = compileAbilitySource(source);
      this.#store.set("abilityFactories", source, factory);
    }
    return factory;
  }

  async save(scenarioId: ScenarioId, source: string) {
    try {
      this.#factoryFor(source);
    }
    catch {
      return failure("invalid", "Invalid ability source");
    }

    await this.#repository.save(scenarioId, source);
    this.#store.delete("policySources", scenarioId);
    return success({ source });
  }

  async clear(scenarioId: ScenarioId): Promise<void> {
    await this.#repository.remove(scenarioId);
    this.#store.delete("policySources", scenarioId);
  }
}

export function getDefaultAbilitySource(id: ScenarioId): string {
  const scenario = findScenario(id);
  if (!scenario) throw new Error(`Unknown scenario "${id}".`);

  return scenario.abilitySource;
}
