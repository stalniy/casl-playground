import { invalidInput } from "../../domain/errors.ts";
import type { ScenarioId } from "../../../app/domain.ts";
import { getDefaultAbilitySource } from "../../../app/scenarios.ts";
import { failure, success } from "../../domain/result.ts";
import type { PolicyRepository } from "../../infra/repositories/PolicyRepository.ts";
import { compileAbilitySource, CreateAppAbility } from "../compileAbilitySource.ts";
import type { SessionStore } from "../../infra/SessionStore.ts";
import type { SessionStoreValues } from "../SessionStoreValues.ts";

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
      catch (error) {
        return failure(invalidInput({ code: "invalid_ability_source", message: "Invalid ability source", cause: error }));
      }
    }

    await this.#repository.save(scenarioId, source);
    return success({ source });
  }
}

export interface Policy {
  source: string;
  isDefault: boolean;
  createAbility: CreateAppAbility;
}
