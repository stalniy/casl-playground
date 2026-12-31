import type { Identity } from "../../../app/domain.ts";
import type { DbAdapter } from "../db/createDbAdapter.ts";

export class UserRepository {
  readonly #db: DbAdapter;

  constructor(db: DbAdapter) {
    this.#db = db;
  }

  async list() {
    const { rows } = await this.#db.query<Identity & Record<string, unknown>>(
      `SELECT id, name, role, "tenantId" FROM users ORDER BY id`,
    );
    return rows;
  }

  async find(id: string) {
    const { rows } = await this.#db.query<Identity & Record<string, unknown>>(
      `SELECT id, name, role, "tenantId" FROM users WHERE id = $1`,
      [id],
    );
    return rows[0];
  }
}
