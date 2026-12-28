import type { UseAuthorizedSession } from "../session";
import type { Api } from "../context";
import { success } from "../../domain/result";
import { errorResponse } from "../error-response";

export function registerGetDatabase(app: Api, useAuthorized: UseAuthorizedSession) {
  app.get("/database", async (c) => {
    const result = await useAuthorized(c, async ({ dbAdapter }) => success(await dbAdapter.dump()));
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
