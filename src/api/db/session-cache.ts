import type { AnyAbility } from "@casl/ability";
import type { Identity, ScenarioId } from "../../app/domain";
import type { DataModel } from "./model";

export class SessionCache {
  model?: DataModel;
  readonly #policies = new Map<ScenarioId, PolicyCache>();

  policy(scenario: ScenarioId) {
    let cache = this.#policies.get(scenario);
    if (!cache) {
      cache = new PolicyCache();
      this.#policies.set(scenario, cache);
    }
    return cache;
  }
}

export class PolicyCache {
  source?: string | null;
  readonly abilities = new Map<string, { identity: string; ability: AnyAbility }>();

  setPolicy(source: string | null) {
    this.source = source;
    this.abilities.clear();
  }

  async ability(user: Identity, build: () => AnyAbility | Promise<AnyAbility>) {
    const identity = JSON.stringify(user);
    const cached = this.abilities.get(user.id);
    if (cached?.identity === identity) return cached.ability;
    this.abilities.delete(user.id);
    const ability = await build();
    this.abilities.set(user.id, { identity, ability });
    return ability;
  }
}
