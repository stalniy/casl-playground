import type { ScenarioId } from "../../app/domain";
import { compileAbilitySource } from "../../auth/compile-ability-source";
import { databaseMutation, type DbAdapter } from "../db/createDbAdapter";
import type { SessionCache } from "../db/session-cache";

export function policyService(
  query: DbAdapter["query"],
  commit: () => void,
  cache: SessionCache,
) {
  return {
    async load(scenarioId: ScenarioId): Promise<void> {
      if (!cache.hasAbilityFactory(scenarioId)) {
        const source = (await query<{ source: string }>(
          "SELECT source FROM playground_policy WHERE scenario_id = $1",
          [scenarioId],
        )).rows[0]?.source ?? null;
        cache.setCreateAbility(scenarioId, source);
      }
    },
    sourceFor(scenarioId: ScenarioId) {
      return cache.sourceFor(scenarioId);
    },
    async save(scenarioId: ScenarioId, source: string) {
      await databaseMutation(async () => compileAbilitySource(source));
      await query(
        "INSERT INTO playground_policy (scenario_id, source) VALUES ($1, $2) ON CONFLICT(scenario_id) DO UPDATE SET source = excluded.source",
        [scenarioId, source],
      );
      cache.setCreateAbility(scenarioId, source);
      commit();
      return { source };
    },
    async clear(scenarioId: ScenarioId) {
      await query("DELETE FROM playground_policy WHERE scenario_id = $1", [scenarioId]);
      cache.setCreateAbility(scenarioId, null);
      commit();
    },
  };
}
