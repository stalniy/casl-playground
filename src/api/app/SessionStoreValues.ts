import type { EntitySchema } from "../domain/EntitySchema.ts";
import type { CreateAppAbility } from "./compileAbilitySource.ts";

export type SessionStoreValues = {
  abilityFactories: CreateAppAbility;
  entitySchemas: EntitySchema | Promise<EntitySchema>;
};
