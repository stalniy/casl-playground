import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
import { findEntitySchema } from "../src/api/repositories/entity-schema-repository";
import { createPostgresDb } from "../src/api/db/postgres-schema";
import { createDbAdapter } from "../src/api/db/createDbAdapter";
import { traceAuthorization } from "../src/api/services/authorization";
import { entityRepository } from "../src/api/repositories/entity-repository";
import { entitiesService } from "../src/api/services/entities";
import type { ExecutionTrace } from "../src/api/trace";

describe("Entity CRUD", () => {
  const schema = `CREATE TABLE parents (id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text, name TEXT);
CREATE TABLE children (id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text, name TEXT,
  "parentId" TEXT REFERENCES parents(id));`;
  const seeds = {
    users: defaultSeeds.users,
    parents: [{ id: "p", name: "Parent" }],
    children: [{ id: "a", name: "A", parentId: "p" }, { id: "b", name: "B", parentId: null }],
  };

  async function setup() {
    const db = await createPostgresDb(schema, seeds);
    const model = await findEntitySchema(db);
    const trace: ExecutionTrace = { steps: [], sql: [], authorization: [] };
    const adapter = createDbAdapter(db, trace);
    const use = () => {
      const { can, build } = new AbilityBuilder(createMongoAbility);
      can("read", ["Parent", "Child"]);
      can("update", "Child");
      can("create", "Child");
      return entitiesService(
        entityRepository(adapter, model),
        model,
        build(),
        traceAuthorization("abac", trace, model),
        defaultSeeds.users[0].id,
      );
    };
    return { db, use };
  }

  it("rejects changing an existing id without changing other fields", async () => {
    const fixture = await setup();
    try {
      await expect(fixture.use().save("children", { action: "update", key: { id: "a" }, data: { id: "new", name: "Changed" } }))
        .rejects.toMatchObject({ status: 400 });
      expect((await fixture.db.query("SELECT id, name FROM children WHERE id = 'a'")).rows)
        .toEqual([{ id: "a", name: "A" }]);
    }
    finally { await fixture.db.close(); }
  });

  it("returns a database-generated id on create and accepts an explicit id", async () => {
    const fixture = await setup();
    try {
      const generated = await fixture.use().save("children", { action: "create", data: { name: "Generated" } });
      expect(generated.id).toMatch(/^[a-f0-9-]{36}$/);
      expect(await fixture.use().save("children", { action: "create", data: { id: "named", name: "Named" } }))
        .toMatchObject({ id: "named" });
      await expect(fixture.use().save("children", { action: "create", data: { id: "named", name: "Duplicate" } }))
        .rejects.toMatchObject({ status: 400 });
    }
    finally { await fixture.db.close(); }
  });
});
