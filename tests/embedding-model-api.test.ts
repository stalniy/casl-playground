import { resultValue } from "./result-value";
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { createApi } from "../src/api/createApi";
import { persistentSessions } from "./persistent-sessions";
import { postgresDefaultSql } from "../src/api/infrastructure/db/postgres-schema";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import { findEntitySchema } from "../src/api/infrastructure/repositories/entity-schema-repository";
import type { EntitySchema } from "../src/app/domain";

describe("Embedding model API", () => {
  it("validates declarations without replacing data and preserves comments through reload, export, and reset", async () => {
    const storage = persistentSessions();
    let api = createApi("/api", storage.sessions);
    const request = (path: string, method = "GET", data?: unknown) => api.fetch(new Request(`http://localhost/api${path}`, {
      method,
      headers: {
        "x-playground-session": "embeddings",
        "x-playground-scenario": "abac",
        "x-playground-identity": "eli",
        "content-type": "application/json",
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    }), { trace: { sql: [], steps: [], authorization: [] } });
    const model = async () => await (await request("/model")).json() as EntitySchema;
    const initialModel = await model();
    expect(initialModel.rootEntityTypes.map(entity => entity.name)).not.toContain("ProjectMembership");
    expect(initialModel.entities.flatMap(entity => entity.embeddings ?? [])).toHaveLength(1);
    expect(initialModel.entities.find(entity => entity.table === "users")?.embeddings).toEqual([]);
    const before = await model();
    for (const [path, method] of [["/model/validate", "POST"], ["/model", "PUT"]]) {
      const result = await request(path, method, {
        sql: `${postgresDefaultSql}\nCOMMENT ON TABLE projects IS '@embed(missing as members)';`,
        seeds: defaultSeeds,
      });
      expect(result.status).toBe(400);
      const error = await result.text();
      expect(error).toContain("projects");
      expect(error).toContain("missing");
      expect(await model()).toEqual(before);
    }
    const sql = `${postgresDefaultSql}
    CREATE TABLE notes (code text primary key, project text references projects(id));
    COMMENT ON TABLE projects IS 'Description @embed(project_memberships as members, notes as notes)';`;
    expect((await request("/model", "PUT", { sql, seeds: defaultSeeds })).status).toBe(200);
    api = createApi("/api", await storage.reload());
    expect((await model()).entities.find(entity => entity.table === "projects")?.embeddings?.map(item => item.field))
      .toEqual(["members", "notes"]);
    const exported = await (await request("/database")).text();
    const restored = await PGlite.create();
    try {
      await restored.exec(exported);
      expect((resultValue(await findEntitySchema(restored))).getEntityTypes().find(entity => entity.table === "projects")?.comment)
        .toBe("Description @embed(project_memberships as members, notes as notes)");
    }
    finally {
      await restored.close();
    }
    const unannotated = postgresDefaultSql.replace(/^COMMENT ON TABLE .*;$/gm, "");
    expect((await request("/model", "PUT", { sql: unannotated, seeds: defaultSeeds })).status).toBe(200);
    api = createApi("/api", await storage.reload());
    const unannotatedModel = await model();
    expect(unannotatedModel.entities.flatMap(entity => entity.embeddings ?? [])).toEqual([]);
    expect(unannotatedModel.rootEntityTypes).toEqual(unannotatedModel.entities);
    expect((await request("/reset-all", "POST")).status).toBe(204);
    const resetModel = await model();
    expect(resetModel.entities.flatMap(entity => entity.embeddings ?? [])).toHaveLength(1);
    expect(resetModel.entities.find(entity => entity.table === "users")?.embeddings).toEqual([]);
    await storage.close();
  }, 30000);
});
