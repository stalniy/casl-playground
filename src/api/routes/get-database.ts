import { exportDatabase } from '../../db/schema';
import type { UseSession } from '../authorization';
import type { Api } from '../context';

export function registerGetDatabase(app: Api, use: UseSession) {
  app.get('/database', async c => {
    const bytes = await use(c, (_query, _commit, db) => exportDatabase(db));
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': 'application/vnd.sqlite3',
        'content-disposition': `attachment; filename="casl-${c.get('scenario').id}.sqlite"`,
      },
    });
  });
}
