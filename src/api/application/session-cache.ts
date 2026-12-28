import type { Scenario } from "../../app/domain";
import { compileAbilitySource, type CreateAppAbility } from "./compileAbilitySource";
import { defaultAbilitySource } from "./defaultAbilitySource";
import type { EntitySchema } from "../domain/EntitySchema";
import type { DbAdapter } from "../infrastructure/db/createDbAdapter";
import { EntitySchemaRepository } from "../infrastructure/repositories/EntitySchemaRepository";

export class SessionCache {
  #entitySchema?: EntitySchema;
  readonly #abilityFactories = new Map<Scenario["id"], {
    source: string | null;
    createAbility: CreateAppAbility;
  }>();

  clear() {
    this.#entitySchema = undefined;
    this.#abilityFactories.clear();
  }

  async getEntitySchema(db: DbAdapter) {
    if (!this.#entitySchema) {
      const schema = await new EntitySchemaRepository(db).findEntitySchema();
      if (!schema.ok) throw new Error(schema.error.message);
      this.#entitySchema = schema.value;
    }
    return this.#entitySchema;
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
