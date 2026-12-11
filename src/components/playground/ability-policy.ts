import type { AnyAbility } from "@casl/ability";
import type { Identity } from "../../app/domain";
import { abilityFromRules } from "../../auth/validated-rules";
import { executeAbility } from "../../runtime/ability-execution";
import type { Scenario } from "../../scenarios";

export class AbilityPolicy {
  #key = "";
  #ability?: AnyAbility;
  #job?: AbortController;

  clear() {
    this.#job?.abort();
    this.#key = "";
    this.#ability = undefined;
  }

  resolve(
    scenario: Scenario,
    user: Identity,
    edited: string | null,
    apiBase: string,
    changed: (error?: string) => void,
  ) {
    if (edited === null) {
      this.clear();
      return scenario.ability(user);
    }
    const key = JSON.stringify([scenario.id, user, edited, apiBase]);
    if (key !== this.#key) {
      this.clear();
      this.#key = key;
      const job = new AbortController();
      this.#job = job;
      void executeAbility(edited, scenario.id, user, apiBase, job.signal).then(
        (rules) => {
          if (job.signal.aborted || this.#key !== key) return;
          this.#ability = abilityFromRules(rules, scenario.id);
          changed();
        },
        (error) => {
          if (!job.signal.aborted && this.#key === key) changed(error.message);
        },
      );
    }
    return this.#ability ?? abilityFromRules([], scenario.id);
  }
}
