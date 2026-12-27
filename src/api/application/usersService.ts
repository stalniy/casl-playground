import type { Identity } from "../../app/domain";
import type { DbAdapter } from "../infrastructure/db/createDbAdapter";

export function usersService(query: DbAdapter["query"]) {
  return {
    async list() {
      return (await query<Identity & Record<string, unknown>>(
        `SELECT id, name, role, "tenantId" FROM users ORDER BY id`,
      )).rows;
    },

    async get(id: string) {
      return (await query<Identity & Record<string, unknown>>(
        `SELECT id, name, role, "tenantId" FROM users WHERE id = $1`,
        [id],
      )).rows[0];
    },
  };
}
