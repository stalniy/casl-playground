import type { ScenarioId } from "../../app/domain";
import { findScenario } from "../../app/scenarios";

export function defaultAbilitySource(id: ScenarioId): string {
  const scenario = findScenario(id);
  if (!scenario) throw new Error(`Unknown scenario "${id}".`);

  return scenario.abilitySource;
}
