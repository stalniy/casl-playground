import type { ScenarioId } from "../../../app/domain";
import { failure, success } from "../../domain/result";
import type { PolicyRepository } from "../../infra/repositories/PolicyRepository";
import type { SessionCache } from "../session-cache";

export class PolicyService {
  readonly #repository: PolicyRepository;
  readonly #cache: SessionCache;

  constructor(repository: PolicyRepository, cache: SessionCache) {
    this.#repository = repository;
    this.#cache = cache;
  }

  async load(scenarioId: ScenarioId) {
    if (!this.#cache.hasAbilityFactory(scenarioId)) {
      const source = await this.#repository.findSource(scenarioId);
      this.#cache.setCreateAbility(scenarioId, source);
    }
  }

  sourceFor(scenarioId: ScenarioId) {
    return this.#cache.sourceFor(scenarioId);
  }

  async save(scenarioId: ScenarioId, source: string) {
    const currentAbilitySource = this.#cache.sourceFor(scenarioId);
    try {
      this.#cache.setCreateAbility(scenarioId, source);
    }
    catch {
      return failure("invalid", "Invalid ability source");
    }

    try {
      await this.#repository.save(scenarioId, source);
    }
    catch (error) {
      this.#cache.setCreateAbility(scenarioId, currentAbilitySource);
      throw error;
    }
    return success({ source });
  }

  async clear(scenarioId: ScenarioId) {
    await this.#repository.remove(scenarioId);
    this.#cache.setCreateAbility(scenarioId, null);
  }
}
