import type { Database } from 'sql.js';
import type { Identity, ScenarioId } from '../../app/domain';
import { compileEditedAbility } from '../../auth/edited-ability';
import { accessibleBy } from '../db/predicate';
import { quote } from '../db/model';
import type { DataModel } from '../db/model';
import type { createDbAdapter } from '../db/createDbAdapter';
import { failure, success, type Result } from './result';

export function validatePolicyForUsers(source: string, scenario: ScenarioId, users: Identity[], model: DataModel, db: Database): Result<void> {
  try {
    const define = compileEditedAbility(source, scenario);
    for (const user of users) {
      const ability = define(user);
      for (const entity of model.entities) {
        for (const action of ['read', 'create', 'update', 'delete', 'manage'] as const) {
          const { sql } = accessibleBy(ability, scenario, action, entity.name, model);
          db.prepare(`SELECT 1 FROM ${quote(entity.table)} WHERE ${sql} LIMIT 0`).free();
        }
      }
    }
    return success(undefined);
  } catch (error) {
    return failure('invalid', error instanceof Error ? error.message : String(error));
  }
}

export function policyService(
  db: Database,
  q: ReturnType<typeof createDbAdapter>,
  scenario: ScenarioId,
  commit: () => void,
  listUsers: () => Identity[],
  model: DataModel,
) {
  // Loading the active policy is setup and has no SQL step in the inspector.
  const source = (db.exec('SELECT source FROM playground_policy WHERE id = 1')[0]?.values[0][0] ?? null) as string | null;

  return {
    source,

    get(): Result<{ source: string | null }> {
      return success({ source });
    },

    save(source: string): Result<{ source: string }> {
      const validation = validatePolicyForUsers(source, scenario, listUsers(), model, db);
      if (!validation.ok) return validation;

      q.run('INSERT INTO playground_policy VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET source = excluded.source', [source]);
      commit();
      return success({ source });
    },

    clear(): Result<void> {
      q.run('DELETE FROM playground_policy WHERE id = 1');
      commit();
      return success(undefined);
    },
  };
}
