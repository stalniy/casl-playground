import type { ScenarioId } from "../../../app/domain.ts";
import type { DbAdapter } from "../db/createDbAdapter.ts";

export class PolicyRepository {
  readonly #db: Pick<DbAdapter, "query">;

  constructor(db: Pick<DbAdapter, "query">) {
    this.#db = db;
  }

  async initializeRows(scenarioIds: ScenarioId[]) {
    await this.#db.query(
      `INSERT INTO "casl-playground".playground_policy (scenario_id)
       SELECT unnest($1::text[]) ON CONFLICT (scenario_id) DO NOTHING`,
      [scenarioIds],
    );
  }

  async findSource(scenarioId: ScenarioId): Promise<string | null> {
    const { rows } = await this.#db.query<{ source: string | null }>(
      `SELECT source FROM "casl-playground".playground_policy WHERE scenario_id = $1 FOR SHARE`,
      [scenarioId],
    );
    return rows[0].source;
  }

  async save(scenarioId: ScenarioId, source: string | null) {
    await this.#db.query(
      `UPDATE "casl-playground".playground_policy SET source = $2 WHERE scenario_id = $1`,
      [scenarioId, source],
    );
  }

  async clear() {
    await this.#db.query(`UPDATE "casl-playground".playground_policy SET source = NULL WHERE source IS NOT NULL`);
  }
}
