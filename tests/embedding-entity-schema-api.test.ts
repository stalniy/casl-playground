import { resultValue } from "./result-value";
import { describe, expect, it } from "vitest";
import { openTemporaryDatabase } from "../src/api/infra/db/createDbAdapter";
import { createApi } from "../src/api/createApi";
import { persistentSessions } from "./persistent-sessions";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import { EntitySchemaRepository } from "../src/api/infra/repositories/EntitySchemaRepository";
import type { EntitySchema } from "../src/app/domain";

describe("Embedding entity schema API", () => {
  it("validates declarations without replacing data and preserves comments through reload, export, and reset", async () => {
    await using storage = persistentSessions();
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
    const getEntitySchema = async () => await (await request("/entity-schema")).json() as EntitySchema;
    const initialEntitySchema = await getEntitySchema();
    expect(initialEntitySchema.rootEntityTypes.map(entity => entity.name)).not.toContain("ProjectMembership");
    expect(initialEntitySchema.entities.flatMap(entity => entity.embeddings ?? [])).toHaveLength(1);
    expect(initialEntitySchema.entities.find(entity => entity.table === "users")?.embeddings).toEqual([]);
    const before = await getEntitySchema();
    const generated = await request("/entity-schema/generate-seeds", "POST", {
      sql: "CREATE TABLE teams (code text primary key);",
    });
    expect(generated.status).toBe(200);
    expect(await generated.json()).toMatchObject({
      users: expect.any(Array),
      teams: expect.any(Array),
    });
    expect(await getEntitySchema()).toEqual(before);
    for (const [path, method] of [["/entity-schema/validate", "POST"], ["/entity-schema", "PUT"]]) {
      const result = await request(path, method, {
        sql: `${DEFAULT_SCHEMA_SQL}\nCOMMENT ON TABLE projects IS '@embed(missing as members)';`,
        seeds: defaultSeeds,
      });
      expect(result.status).toBe(400);
      const error = await result.text();
      expect(error).toContain("projects");
      expect(error).toContain("missing");
      expect(await getEntitySchema()).toEqual(before);
    }
    const sql = `${DEFAULT_SCHEMA_SQL}
    CREATE TABLE notes (code text primary key, project text references projects(id));
    COMMENT ON TABLE projects IS 'Description @embed(project_memberships as members, notes as notes)';`;
    expect((await request("/entity-schema", "PUT", { sql, seeds: defaultSeeds })).status).toBe(200);
    api = createApi("/api", await storage.reload());
    expect((await getEntitySchema()).entities.find(entity => entity.table === "projects")?.embeddings?.map(item => item.field))
      .toEqual(["members", "notes"]);
    const exported = await (await request("/database")).text();
    await using restored = await openTemporaryDatabase();
    await restored.exec(exported);
    expect((resultValue(await new EntitySchemaRepository(restored).findEntitySchema())).listEntityTypeMetadata().find(entity => entity.table === "projects")?.comment)
      .toBe("Description @embed(project_memberships as members, notes as notes)");
    const unannotated = DEFAULT_SCHEMA_SQL.replace(/^COMMENT ON TABLE .*;$/gm, "");
    expect((await request("/entity-schema", "PUT", { sql: unannotated, seeds: defaultSeeds })).status).toBe(200);
    api = createApi("/api", await storage.reload());
    const unannotatedEntitySchema = await getEntitySchema();
    expect(unannotatedEntitySchema.entities.flatMap(entity => entity.embeddings ?? [])).toEqual([]);
    expect(unannotatedEntitySchema.rootEntityTypes).toEqual(unannotatedEntitySchema.entities);
    expect((await request("/reset-all", "POST")).status).toBe(204);
    const resetEntitySchema = await getEntitySchema();
    expect(resetEntitySchema.entities.flatMap(entity => entity.embeddings ?? [])).toHaveLength(1);
    expect(resetEntitySchema.entities.find(entity => entity.table === "users")?.embeddings).toEqual([]);
  }, 30000);
});
