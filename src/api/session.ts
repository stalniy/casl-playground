import type { AnyAbility } from '@casl/ability';
import { HTTPException } from 'hono/http-exception';
import type { Identity } from '../app/domain';
import { compileEditedAbility } from '../auth/edited-ability';
import { createDbAdapter } from '../db/createDbAdapter';
import { exportDatabase } from '../db/schema';
import type { DatabaseSessions } from '../db/session-store';
import { traceAuthorization } from './services/authorization';
import type { ApiContext } from './context';
import { policyService } from './services/policy';
import { projectService } from './services/project';
import { success, type Result } from './services/result';
import { userDirectoryService } from './services/user-directory';
import { workspaceService } from './services/workspace';

type RequestServices = {
  ability: AnyAbility;
  user: Identity;
  projects: ReturnType<typeof projectService>;
  workspaces: ReturnType<typeof workspaceService>;
  users: ReturnType<typeof userDirectoryService>;
  policy: ReturnType<typeof policyService>;
  exportSnapshot: () => Result<Uint8Array>;
};

const statusByError = { invalid: 400, forbidden: 403, conflict: 409 } as const;

function unwrap<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  throw new HTTPException(statusByError[result.value.kind], { message: result.value.message });
}

export function bindSession(sessions: DatabaseSessions) {
  return function use<T>(c: ApiContext, work: (services: RequestServices) => Result<T>) {
    const scenario = c.get('scenario');
    return sessions.use(c.get('session'), scenario, (db, commit) => {
      const trace = c.env.trace;
      const q = createDbAdapter(db, trace.sql, statement => trace.steps.push({ kind: 'sql', statement }));
      const users = userDirectoryService(q, scenario.id, commit);
      const requested = c.get('identity');
      const identity = users.findIdentity(requested);
      trace.steps.push({ kind: 'identity', requested, user: identity.ok ? identity.value : null });
      const user = unwrap(identity);

      const policy = policyService(db, q, scenario.id, commit, users.listUsers);
      const defineAbility = policy.source ? compileEditedAbility(policy.source, scenario.id) : scenario.ability;
      const ability = defineAbility(user, c.get('mode'));
      const authorization = traceAuthorization(scenario.id, trace);

      // Map failures before the database session can persist a snapshot.
      return unwrap(work({
        ability,
        user,
        projects: projectService(q, authorization, commit),
        workspaces: workspaceService(q, authorization, commit, users),
        users,
        policy,
        exportSnapshot: () => success(exportDatabase(db)),
      }));
    });
  };
}

export type UseSession = ReturnType<typeof bindSession>;
