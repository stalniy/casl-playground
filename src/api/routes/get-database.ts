import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerGetDatabase(app: Api, useAuthorized: UseSession) {
  app.get("/database", async (c) => {
    const dump = await useAuthorized(c, async ({ dbAdapter }) => dbAdapter.dump());
    return new Response(dump, {
      headers: {
        "content-type": "application/sql; charset=utf-8",
        "content-disposition": "attachment; filename=\"casl-playground.sql\"",
      },
    });
  });
}
