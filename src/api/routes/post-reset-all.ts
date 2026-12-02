import type { DatabaseSessions } from '../../db/session-store';
import type { Api } from '../context';

export function registerPostResetAll(app: Api, sessions: DatabaseSessions) {
  app.post('/reset-all', async c => {
    await sessions.resetAll(c.get('session'));
    return c.body(null, 204);
  });
}
