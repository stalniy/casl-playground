import type { Identity } from "../../../app/domain.ts";
import type { DbAdapter } from "../db/createDbAdapter.ts";

const JAVASCRIPT_TRIM_WHITESPACE = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

export class UserRepository {
  readonly #db: DbAdapter;

  constructor(db: DbAdapter) {
    this.#db = db;
  }

  async list() {
    const { rows } = await this.#db.query<Identity>(
      `SELECT id, name, role, "tenantId" FROM users ORDER BY id`,
    );
    return rows;
  }

  async find(id: string) {
    const { rows } = await this.#db.query<Identity>(
      `SELECT id, name, role, "tenantId" FROM users WHERE id = $1`,
      [id],
    );
    return rows[0];
  }

  async hasValidUsers(): Promise<boolean> {
    const { rows } = await this.#db.query(
      `SELECT 1 FROM users
        WHERE id::text COLLATE "C" ~ '^[a-zA-Z0-9_-]{1,80}$'
          AND jsonb_typeof(to_jsonb(name)) = 'string'
          AND jsonb_typeof(to_jsonb(role)) = 'string'
          AND jsonb_typeof(to_jsonb("tenantId")) = 'string'
          AND btrim(name::text, $1) <> ''
          AND btrim(role::text, $1) <> ''
          AND btrim("tenantId"::text, $1) <> ''
        LIMIT 1`,
      [JAVASCRIPT_TRIM_WHITESPACE],
    );
    return rows.length > 0;
  }
}
