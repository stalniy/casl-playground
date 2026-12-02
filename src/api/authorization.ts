import { HTTPException } from 'hono/http-exception';
import type { Database } from 'sql.js';
import type { Action, Identity, ResourceType, ScenarioId, Workspace } from '../app/domain';
import { compileEditedAbility } from '../auth/edited-ability';
import { inspectAbility, ruleTarget } from '../auth/enforcement';
import { accessibleBy } from '../db/predicate';
import { queries } from '../db/queries';
import type { DatabaseSessions } from '../db/session-store';
import type { AbilityCheck, PredicateTrace } from '../inspector/types';
import type { ApiContext } from './context';

export function forbidden() {
  return new HTTPException(403, { message: 'The current CASL ability does not grant access to this operation or record.' });
}

export function validatePolicyForUsers(source: string, scenario: ScenarioId, users: Identity[]) {
  try {
    const define = compileEditedAbility(source, scenario);
    for (const user of users) {
      for (const mode of ['denormalized', 'sql'] as const) {
        const ability = define(user, mode);
        for (const type of ['Project', 'Workspace'] as const) {
          for (const action of ['read', 'create', 'update', 'delete', 'manage'] as const) {
            accessibleBy(ability, scenario, action, type);
          }
        }
      }
    }
  } catch (error) {
    throw new HTTPException(400, { message: error instanceof Error ? error.message : String(error) });
  }
}

function authorizedQueries(c: ApiContext, db: Database) {
  const trace = c.env.trace;
  const query = queries(db, trace.sql, statement => trace.steps.push({ kind: 'sql', statement }));
  const scenario = c.get('scenario');
  const requested = c.get('identity');
  const user = query.all<Identity>('SELECT id, name, role, tenantId FROM users WHERE id = ?', [requested])[0];
  trace.steps.push({ kind: 'identity', requested, user: user ?? null });
  if (!user) throw new HTTPException(400, { message: 'Unknown simulated identity.' });
  const source = db.exec('SELECT source FROM playground_policy WHERE id = 1')[0]?.values[0][0] as string | undefined;
  const defineAbility = source ? compileEditedAbility(source, scenario.id) : scenario.ability;
  const ability = defineAbility(user, c.get('mode'));

  function observeCheck(action: Action, type: ResourceType, resource?: Workspace, resourceState?: AbilityCheck['resourceState']) {
    const result = inspectAbility(ability, scenario.id, action, type, resource);
    const decision: AbilityCheck = { stage: result.call.attributes ? 'object' : 'type', ...result, resourceState };
    trace.authorization.push(decision);
    trace.steps.push({ kind: 'check', decision });
    return result.allowed;
  }

  return {
    ...query,
    user,
    listUsers: () => query.all<Identity>('SELECT id, name, role, tenantId FROM users ORDER BY rowid'),
    source: source ?? null,
    check(action: Action, type: ResourceType, resource?: Workspace, resourceState?: AbilityCheck['resourceState']) {
      if (!observeCheck(action, type, resource, resourceState)) throw forbidden();
    },
    predicate(action: Action, type: ResourceType) {
      // The type check shows whether a grant is possible. The SQL predicate applies the actual record conditions.
      observeCheck(action, type);
      const { sql, params } = accessibleBy(ability, scenario.id, action, type);
      const target = ruleTarget(scenario.id, action, type);
      const filter: PredicateTrace = {
        stage: 'sql-filter', scenario: scenario.id, action, subject: type, predicate: sql, params,
        relevantRules: ability.rulesFor(target.action, target.type).map(rule => rule.origin),
      };
      trace.authorization.push(filter);
      trace.steps.push({ kind: 'predicate', filter });
      return { sql, params };
    },
  };
}

export type AuthorizedQueries = ReturnType<typeof authorizedQueries>;

export function bindSession(sessions: DatabaseSessions) {
  return function use<T>(c: ApiContext, work: (query: AuthorizedQueries, commit: () => void, db: Database) => T) {
    return sessions.use(c.get('session'), c.get('scenario'), (db, commit) => work(authorizedQueries(c, db), commit, db));
  };
}

export type UseSession = ReturnType<typeof bindSession>;
