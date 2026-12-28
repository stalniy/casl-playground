import type { ScenarioId } from "../../../app/domain";
import type { DbAdapter } from "../db/createDbAdapter";

type SavedPolicy = { scenario_id: ScenarioId; source: string };

export class PolicyRepository {
  readonly #db: Pick<DbAdapter, "query">;

  constructor(db: Pick<DbAdapter, "query">) {
    this.#db = db;
  }

  async findSource(scenarioId: ScenarioId): Promise<string | null> {
    const { rows } = await this.#db.query<{ source: string }>(
      "SELECT source FROM playground_policy WHERE scenario_id = $1",
      [scenarioId],
    );
    return rows[0]?.source ?? null;
  }

  async save(scenarioId: ScenarioId, source: string) {
    await this.#db.query(
      "INSERT INTO playground_policy (scenario_id, source) VALUES ($1, $2) ON CONFLICT(scenario_id) DO UPDATE SET source = excluded.source",
      [scenarioId, source],
    );
  }

  async remove(scenarioId: ScenarioId) {
    await this.#db.query("DELETE FROM playground_policy WHERE scenario_id = $1", [scenarioId]);
  }

  async list() {
    const { rows } = await this.#db.query<SavedPolicy>(
      "SELECT scenario_id, source FROM playground_policy",
    );
    return rows;
  }

  async restore(policies: SavedPolicy[]) {
    for (const { scenario_id, source } of policies) {
      await this.#db.query("INSERT INTO playground_policy (scenario_id, source) VALUES ($1, $2)", [scenario_id, source]);
    }
  }
}
