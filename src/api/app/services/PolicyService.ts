import type { ScenarioId } from "../../../app/domain";
import { findScenario } from "../../../app/scenarios";
import { failure, success } from "../../domain/result";
import type { PolicyRepository } from "../../infra/repositories/PolicyRepository";
import { compileAbilitySource, CreateAppAbility } from "../compileAbilitySource";
import type { SessionStore } from "../../infra/SessionStore";
import type { SessionStoreValues } from "../SessionStoreValues";

export type PolicyStoreValues = Pick<SessionStoreValues, "abilityFactories">;

export class PolicyService {
  readonly #repository: PolicyRepository;
  readonly #store: SessionStore<PolicyStoreValues>;

  constructor(repository: PolicyRepository, store: SessionStore<PolicyStoreValues>) {
    this.#repository = repository;
    this.#store = store;
  }

  async load(scenarioId: ScenarioId): Promise<Policy> {
    const savedSource = await this.#repository.findSource(scenarioId);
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

  async save(scenarioId: ScenarioId, source: string | null) {
    if (source !== null) {
      try {
        this.#factoryFor(source);
      }
      catch {
        return failure("invalid", "Invalid ability source");
      }
    }

    await this.#repository.save(scenarioId, source);
    return success({ source });
  }
}

export function getDefaultAbilitySource(id: ScenarioId): string {
  const scenario = findScenario(id);
  if (!scenario) throw new Error(`Unknown scenario "${id}".`);

  return scenario.abilitySource;
}

export interface Policy {
  source: string;
  isDefault: boolean;
  createAbility: CreateAppAbility;
}
