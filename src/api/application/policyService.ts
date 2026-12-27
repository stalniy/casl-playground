import type { ScenarioId } from "../../app/domain";
import { failure, success } from "../domain/result";
import { type DbAdapter } from "../infrastructure/db/createDbAdapter";
import type { SessionCache } from "../infrastructure/session-cache";

export function policyService(
  query: DbAdapter["query"],
  cache: SessionCache,
) {
  return {
    async load(scenarioId: ScenarioId): Promise<void> {
      if (!cache.hasAbilityFactory(scenarioId)) {
        const { rows } = await query<{ source: string }>(
          "SELECT source FROM playground_policy WHERE scenario_id = $1",
          [scenarioId],
        );
        const source = rows[0]?.source ?? null;
        cache.setCreateAbility(scenarioId, source);
      }
    },
    sourceFor(scenarioId: ScenarioId) {
      return cache.sourceFor(scenarioId);
    },
    async save(scenarioId: ScenarioId, source: string) {
      const currentAbilitySource = cache.sourceFor(scenarioId);
      try {
        cache.setCreateAbility(scenarioId, source);
      }
      catch {
        return failure("invalid", "Invalid ability source");
      }

      try {
        await query(
          "INSERT INTO playground_policy (scenario_id, source) VALUES ($1, $2) ON CONFLICT(scenario_id) DO UPDATE SET source = excluded.source",
          [scenarioId, source],
        );
      }
      catch (error) {
        cache.setCreateAbility(scenarioId, currentAbilitySource);
        throw error;
      }
      return success({ source });
    },
    async clear(scenarioId: ScenarioId) {
      await query("DELETE FROM playground_policy WHERE scenario_id = $1", [scenarioId]);
      cache.setCreateAbility(scenarioId, null);
    },
  };
}
