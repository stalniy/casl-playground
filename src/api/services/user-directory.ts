import type { Identity, ScenarioId, UserDirectory } from "../../app/domain";
import type { createDbAdapter } from "../db/createDbAdapter";
import { failure, success, type Result } from "./result";

export function userDirectoryService(
  q: ReturnType<typeof createDbAdapter>,
  scenario: ScenarioId,
  commit: () => void,
) {
  function listUsers() {
    return q.findAll<Identity>("SELECT id, name, role, tenantId FROM users ORDER BY rowid");
  }

  return {
    findIdentity(id: string): Result<Identity> {
      const user = q.findAll<Identity>("SELECT id, name, role, tenantId FROM users WHERE id = ?", [
        id,
      ])[0];
      return user ? success(user) : failure("invalid", "Unknown simulated identity.");
    },

    listUsers,

    list(): Result<UserDirectory> {
      return success({
        users: listUsers(),
        tenants: q
          .findAll<{ tenantId: string }>("SELECT DISTINCT tenantId FROM users ORDER BY tenantId")
          .map(tenant => tenant.tenantId),
      });
    },

    belongsToTenant(userId: string, tenantId: string) {
      return (
        q.findAll("SELECT 1 FROM users WHERE id = ? AND tenantId = ?", [userId, tenantId]).length
        > 0
      );
    },

    create(data: Omit<Identity, "id">, source: string | null): Result<Identity> {
      const tenants = q.findAll("SELECT id FROM tenants WHERE id = ?", [data.tenantId]);
      if (!tenants.length) return failure("invalid", "Choose a tenant from this scenario.");

      const user = { id: crypto.randomUUID(), ...data };
      void source;
      q.run("INSERT INTO users (id, name, role, tenantId) VALUES (?, ?, ?, ?)", [
        user.id,
        user.name,
        user.role,
        user.tenantId,
      ]);
      commit();
      return success(user);
    },
  };
}
