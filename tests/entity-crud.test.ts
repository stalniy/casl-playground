import { resultValue } from "./result-value.ts";
import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds.ts";
import { createEntitySchemaService } from "./entity-schema-service.ts";
import { createPostgresDb } from "./postgres-db.ts";
import { EntityService } from "../src/api/app/services/EntityService.ts";
import { EntityAuthorizationService } from "../src/api/app/services/EntityAuthorizationService.ts";
import type { ExecutionTrace } from "../src/api/app/trace.ts";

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
    const { service, actor } = fixture;
    await expect(service.save("children", { action: "update", key: { id: "a" }, data: { id: "new", name: "Changed" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "immutable_key_changed" } });
    expect((await fixture.db.query("SELECT id, name FROM children WHERE id = 'a'")).rows)
      .toEqual([{ id: "a", name: "A" }]);
  });

  it("returns a database-generated id on create and accepts an explicit id", async () => {
    await using fixture = await setup();
    const { service, actor } = fixture;
    const { props: generated } = resultValue(await service.save("children", { action: "create", data: { name: "Generated" } }, actor));
    expect(generated.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(resultValue(await service.save("children", { action: "create", data: { id: "named", name: "Named" } }, actor)).props)
      .toMatchObject({ id: "named" });
    await expect(service.save("children", { action: "create", data: { id: "named", name: "Duplicate" } }, actor))
      .resolves.toMatchObject({ ok: false, error: { code: "entity_save_rejected", details: { sqlState: "23505" } } });
  });

  async function setup() {
    const db = resultValue(await createPostgresDb(schema, seeds));
    try {
      const trace: ExecutionTrace = { steps: [], sql: [], authorization: [] };
      const adapter = db.withTrace(trace);
      const { can, build } = new AbilityBuilder(createMongoAbility);
      can("read", ["Parent", "Child"]);
      can("update", "Child");
      can("create", "Child");
      return {
        db,
        service: new EntityService(adapter, createEntitySchemaService(db)),
        actor: new EntityAuthorizationService(defaultSeeds.users[0], "abac", trace, () => build()),
        async [Symbol.asyncDispose]() {
          await db.close();
        },
      };
    }
    catch (error) {
      await db.close();
      throw error;
    }
  }
});
