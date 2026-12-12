import { PolicyCache } from "../db/session-cache";
import { databaseMutation, type DbAdapter } from "../db/createDbAdapter";
import type { ScenarioId } from "../../app/domain";
import { compileEditedAbility } from "../../auth/edited-ability";

export async function policyService(
  query: DbAdapter["query"],
  scenario: ScenarioId,
  commit: () => void,
  cache = new PolicyCache(),
) {
  if (cache.source === undefined)
    cache.source = (await query<{ source: string }>(
      "SELECT source FROM playground_policy WHERE scenario_id = $1",
      [scenario],
    )).rows[0]?.source ?? null;
  const source = cache.source;
  return {
    source,
    get: () => ({ source }),
    async save(source: string) {
      await databaseMutation(async () => {
        compileEditedAbility(source);
      });
      await query(
        "INSERT INTO playground_policy (scenario_id, source) VALUES ($1, $2) ON CONFLICT(scenario_id) DO UPDATE SET source = excluded.source",
        [scenario, source],
      );
      cache.setPolicy(source);
      commit();
      return { source };
    },
    async clear() {
      await query("DELETE FROM playground_policy WHERE scenario_id = $1", [scenario]);
      cache.setPolicy(null);
      commit();
    },
  };
}
