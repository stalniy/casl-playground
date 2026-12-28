import type { EntitySchema } from "../domain/EntitySchema";
import type { CreateAppAbility } from "./compileAbilitySource";

export type SessionStoreValues = {
  policySources: string | null;
  abilityFactories: CreateAppAbility;
  entitySchemas: EntitySchema | Promise<EntitySchema>;
};
