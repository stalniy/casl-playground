import type { ScenarioId } from "../../../app/domain";
import type { DbAdapter } from "../db/createDbAdapter";

type SavedPolicy = { scenario_id: ScenarioId; source: string };

export class PolicyRepository {
  readonly #db: Pick<DbAdapter, "query">;

  constructor(db: Pick<DbAdapter, "query">) {
    this.#db = db;
  }

  async initializeRows(scenarioIds: ScenarioId[]) {
    await this.#db.query(
      "INSERT INTO playground_policy (scenario_id) SELECT unnest($1::text[]) ON CONFLICT (scenario_id) DO NOTHING",
      [scenarioIds],
    );
  }

  async findSource(scenarioId: ScenarioId): Promise<string | null> {
    const { rows } = await this.#db.query<{ source: string | null }>(
      "SELECT source FROM playground_policy WHERE scenario_id = $1 FOR SHARE",
      [scenarioId],
    );
    return rows[0].source;
  }

  async save(scenarioId: ScenarioId, source: string | null) {
    await this.#db.query(
      "UPDATE playground_policy SET source = $2 WHERE scenario_id = $1",
      [scenarioId, source],
    );
  }

  async list() {
    const { rows } = await this.#db.query<SavedPolicy>(
      "SELECT scenario_id, source FROM playground_policy WHERE source IS NOT NULL",
    );
    return rows;
  }

  async restore(policies: SavedPolicy[]) {
    for (const { scenario_id, source } of policies) {
      await this.save(scenario_id, source);
    }
  }
}
