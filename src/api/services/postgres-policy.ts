import type { PGlite } from "@electric-sql/pglite";
import type { Identity, ScenarioId } from "../../app/domain";
import { compileEditedAbility } from "../../auth/edited-ability";
import { accessibleBy } from "../db/predicate";
import { quote, type DataModel } from "../db/model";

export async function validatePostgresPolicy(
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
          "postgres",
        );
        await db.query(
          `SELECT 1 FROM ${quote(entity.table)} WHERE ${filter.sql} LIMIT 0`,
          filter.params,
        );
      }
    }
  }
}
