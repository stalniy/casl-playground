import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerGetDatabase(app: Api, use: UseSession) {
  app.get("/database", async (c) => {
    const dump = await use(c, async ({ db, query }) => {
      const path = (await query<{ search_path: string }>("SHOW search_path")).rows[0].search_path;
      const settings = (await query<{ name: string; setting: string }>(
        "SELECT name, setting FROM pg_settings WHERE source = 'session'",
      )).rows;
      try {
        const sql = await (await pgDump({ pg: db })).text();
        return `${sql}\nSELECT pg_catalog.set_config('search_path', '${path.replaceAll("'", "''")}', false);\n`;
      }
      finally {
        if (db.isInTransaction()) await db.exec("ROLLBACK");
        await db.exec("RESET ALL");
        for (const { name, setting } of settings)
          await db.query("SELECT pg_catalog.set_config($1, $2, false)", [name, setting]);
      }
    });
    return new Response(dump, {
      headers: {
        "content-type": "application/sql; charset=utf-8",
        "content-disposition": `attachment; filename="casl-${c.get("scenario").id}.sql"`,
      },
    });
  });
}
