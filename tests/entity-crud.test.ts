import { resultValue } from "./result-value";
import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import { findEntitySchema } from "../src/api/infrastructure/repositories/entity-schema-repository";
import { createPostgresDb } from "../src/api/infrastructure/db/postgres-schema";
import { createDbAdapter } from "../src/api/infrastructure/db/createDbAdapter";
import { traceAuthorization } from "../src/api/application/authorization";
import { entityRepository } from "../src/api/infrastructure/repositories/entity-repository";
import { entitiesService } from "../src/api/application/entitiesService";
import type { ExecutionTrace } from "../src/api/application/trace";

describe("Entity CRUD", () => {
  const schema = `CREATE TABLE parents (id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text, name TEXT);
CREATE TABLE children (id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text, name TEXT,
  "parentId" TEXT REFERENCES parents(id));`;
  const seeds = {
    users: defaultSeeds.users,
    parents: [{ id: "p", name: "Parent" }],
    children: [{ id: "a", name: "A", parentId: "p" }, { id: "b", name: "B", parentId: null }],
  };

  it("rejects changing an existing id without changing other fields", async () => {
    await using fixture = await setup();
    await expect(fixture.use().save("children", { action: "update", key: { id: "a" }, data: { id: "new", name: "Changed" } }))
      .resolves.toMatchObject({ ok: false, error: { kind: "invalid" } });
    expect((await fixture.db.query("SELECT id, name FROM children WHERE id = 'a'")).rows)
      .toEqual([{ id: "a", name: "A" }]);
  });

  it("returns a database-generated id on create and accepts an explicit id", async () => {
    await using fixture = await setup();
    const generated = resultValue(await fixture.use().save("children", { action: "create", data: { name: "Generated" } }));
    expect(generated.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(resultValue(await fixture.use().save("children", { action: "create", data: { id: "named", name: "Named" } })))
      .toMatchObject({ id: "named" });
    await expect(fixture.use().save("children", { action: "create", data: { id: "named", name: "Duplicate" } }))
      .resolves.toMatchObject({ ok: false, error: { kind: "invalid" } });
  });

  async function setup() {
    const db = resultValue(await createPostgresDb(schema, seeds));
    try {
      const model = resultValue(await findEntitySchema(db));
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
        );
      };
      return {
        db,
        use,
        async [Symbol.asyncDispose]() { await db.close(); },
      };
    }
    catch (error) {
      await db.close();
      throw error;
    }
  }
});
