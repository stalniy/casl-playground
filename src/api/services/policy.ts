import { SessionCache } from "../db/session-cache";
import { databaseMutation, type DbAdapter } from "../db/createDbAdapter";
import type { PGlite } from "@electric-sql/pglite";
import type { Identity, ScenarioId } from "../../app/domain";
import { compileEditedAbility } from "../../auth/edited-ability";
import { accessibleBy } from "../db/predicate";
import { quote, type DataModel } from "../db/model";

export async function validatePolicyForUsers(
  source: string,
  scenario: ScenarioId,
  users: Identity[],
  model: DataModel,
  db: PGlite,
) {
  const define = compileEditedAbility(source, scenario);
  for (const user of users) {
    const ability = define(user);
    for (const entity of model.entities) {
      for (const action of [
        "read",
        "create",
        "update",
        "delete",
        "manage",
      ] as const) {
        const filter = accessibleBy(
          ability,
          scenario,
          action,
          entity.name,
          model,
        );
        await db.query(
          `SELECT 1 FROM ${quote(entity.table)} WHERE ${filter.sql} LIMIT 0`,
          filter.params,
        );
      }
    }
  }
}

export async function policyService(
  db: PGlite,
  query: DbAdapter["query"],
  scenario: ScenarioId,
  commit: () => void,
  users: Identity[],
  model: DataModel,
  cache = new SessionCache(),
) {
  if (cache.source === undefined)
    cache.source = (await query<{ source: string }>(
      "SELECT source FROM playground_policy WHERE id = 1",
    )).rows[0]?.source ?? null;
  const source = cache.source;
  return {
    source,
    get: () => ({ source }),
    async save(source: string) {
      await databaseMutation(() => validatePolicyForUsers(source, scenario, users, model, db));
      await query(
        "INSERT INTO playground_policy VALUES (1, $1) ON CONFLICT(id) DO UPDATE SET source = excluded.source",
        [source],
      );
      cache.setPolicy(source);
      commit();
      return { source };
    },
    async clear() {
      await query("DELETE FROM playground_policy WHERE id = 1");
      cache.id = crypto.randomUUID();
      cache.setPolicy(null);
      commit();
    },
  };
}
