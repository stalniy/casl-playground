import type { DatabaseSessions } from '../../db/session-store';
import type { Api } from '../context';

export function registerPostReset(app: Api, sessions: DatabaseSessions) {
  app.post('/reset', async c => {
    await sessions.reset(c.get('session'), c.get('scenario'));
    return c.body(null, 204);
  });
}
