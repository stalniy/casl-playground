import type { UseSession } from "../bindSession.ts";
import type { Api } from "../context.ts";
import { success } from "../../domain/result.ts";

export function registerGetDatabase(app: Api, use: UseSession) {
  app.get("/database", async (c) => {
    const result = await use(c, async ({ db }) => success(await db.dump()));

    return new Response(result.value.stream(), {
      headers: {
        "content-type": "application/sql; charset=utf-8",
        "content-disposition": "attachment; filename=\"casl-playground.sql\"",
        "content-length": String(result.value.size),
      },
    });
  });
}
