import type { EntitySchema } from "../domain/EntitySchema";
import type { CreateAppAbility } from "./compileAbilitySource";

export type SessionStoreValues = {
  policySources: string | null;
  abilityFactories: CreateAppAbility;
  entitySchemas: EntitySchema | Promise<EntitySchema>;
};

export class SessionStore<Values extends object> {
  readonly #namespaces: {
    [Name in keyof Values]: { capacity: number; entries: Map<string, Values[Name]> };
  } = Object.create(null);

  constructor(capacities: Record<keyof Values, number>) {
    for (const name in capacities) {
      const capacity = capacities[name];
      if (!Number.isSafeInteger(capacity) || capacity < 0) {
        throw new RangeError("Namespace capacity must be a non-negative integer.");
      }
      this.#namespaces[name] = { capacity, entries: new Map() };
    }
  }

  get<Name extends keyof Values>(name: Name, key: string): Values[Name] | undefined {
    return this.#namespaces[name].entries.get(key);
  }

  set<Name extends keyof Values>(name: Name, key: string, value: Values[Name]) {
    const { capacity, entries } = this.#namespaces[name];
    entries.set(key, value);
    if (entries.size > capacity) {
      const oldest = entries.keys().next();
      if (!oldest.done) entries.delete(oldest.value);
    }
  }

  delete(name: keyof Values, key: string) {
    this.#namespaces[name].entries.delete(key);
  }

  clear(name: keyof Values) {
    this.#namespaces[name].entries.clear();
  }
}
