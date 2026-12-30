import type { UseSession } from "../bindSession";
import type { Api } from "../context";
import { success } from "../../domain/result";
import { errorResponse } from "../responseUtils";

export function registerGetDatabase(app: Api, use: UseSession) {
  app.get("/database", async (c) => {
    const result = await use(c, async ({ db }) => success(await db.dump()));
    if (!result.ok) return errorResponse(c, result.error);

    return new Response(result.value.stream(), {
      headers: {
        "content-type": "application/sql; charset=utf-8",
        "content-disposition": "attachment; filename=\"casl-playground.sql\"",
        "content-length": String(result.value.size),
      },
    });
  });
}
