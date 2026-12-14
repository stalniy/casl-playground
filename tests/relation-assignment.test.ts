import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
import { introspectPostgres } from "../src/api/db/postgres-model";
import { createPostgresCandidate } from "../src/api/db/postgres-schema";
import { createDbAdapter } from "../src/api/db/createDbAdapter";
import { traceAuthorization } from "../src/api/services/authorization";
import { entityContext } from "../src/api/services/entity-context";
import { entitiesService } from "../src/api/services/entities";
import type { ExecutionTrace } from "../src/api/trace";
import type { Identity } from "../src/app/domain";

describe("Relation assignment", () => {
  const schema = `CREATE TABLE parents (id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text, name TEXT);
CREATE TABLE children (id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text, name TEXT,
  "parentId" TEXT REFERENCES parents(id));`;
  const seeds = {
    users: defaultSeeds.users,
    parents: [{ id: "p", name: "Parent" }],
    children: [{ id: "a", name: "A", parentId: "p" }, { id: "b", name: "B", parentId: null }],
  };

  async function setup(sql = schema) {
    const db = await createPostgresCandidate(sql, seeds);
    const model = await introspectPostgres(db);
    const trace: ExecutionTrace = { steps: [], sql: [], authorization: [] };
    const adapter = createDbAdapter(db, trace);
    const entity = (name: string) => model.entities.find(item => item.table === name)!;
    const use = (deny?: string) => {
      const { can, cannot, build } = new AbilityBuilder(createMongoAbility);
      can("read", ["Parent", "Child"]);
      can("update", "Child");
      can("create", "Child");
      if (deny) cannot("update", "Child", { id: deny });
      const ctx = entityContext(adapter, model, build(), traceAuthorization("abac", trace, model));
      return entitiesService(ctx, defaultSeeds.users[0] as unknown as Identity, () => {});
    };
    const children = async () => (await db.query(
      `SELECT id, "parentId" FROM children ORDER BY id`,
    )).rows;
    return { db, trace, entity, use, children };
  }

  it("checks every changed child and leaves the collection intact on denial", async () => {
    const fixture = await setup();
    try {
      const fk = fixture.entity("children").foreignKeys[0].id;
      await expect(fixture.use("b").assign("parents", { id: "p" }, "children", fk, [{ id: "b" }]))
        .rejects.toMatchObject({ status: 403 });
      expect(await fixture.children()).toEqual([{ id: "a", parentId: "p" }, { id: "b", parentId: null }]);
      expect(fixture.trace.sql.some(item => item.sql.startsWith("UPDATE"))).toBe(false);
      expect(fixture.trace.authorization.filter(item => item.stage === "object").length).toBeGreaterThan(0);
      await fixture.use().assign("parents", { id: "p" }, "children", fk, [{ id: "b" }]);
      expect(await fixture.children()).toEqual([{ id: "a", parentId: null }, { id: "b", parentId: "p" }]);
      expect(fixture.trace.sql.some(item => item.sql === "COMMIT")).toBe(true);
    }
    finally { await fixture.db.close(); }
  });

  it("rejects changing an existing id without changing other fields", async () => {
    const fixture = await setup();
    try {
      await expect(fixture.use().update("children", { id: "a" }, { id: "new", name: "Changed" }))
        .rejects.toMatchObject({ status: 400 });
      expect((await fixture.db.query("SELECT id, name FROM children WHERE id = 'a'")).rows)
        .toEqual([{ id: "a", name: "A" }]);
    }
    finally { await fixture.db.close(); }
  });

  it("returns a database-generated id on create and accepts an explicit id", async () => {
    const fixture = await setup();
    try {
      const generated = await fixture.use().create("children", { name: "Generated" });
      expect(generated.id).toMatch(/^[a-f0-9-]{36}$/);
      expect(await fixture.use().create("children", { id: "named", name: "Named" }))
        .toMatchObject({ id: "named" });
      await expect(fixture.use().create("children", { id: "named", name: "Duplicate" }))
        .rejects.toMatchObject({ status: 400 });
    }
    finally { await fixture.db.close(); }
  });

  it("rolls back a collection update when a UNIQUE foreign key rejects it", async () => {
    const fixture = await setup(schema.replace("\"parentId\" TEXT REFERENCES", "\"parentId\" TEXT UNIQUE REFERENCES"));
    try {
      const fk = fixture.entity("children").foreignKeys[0];
      expect(fk.unique).toBe(true);
      await expect(fixture.use().assign("parents", { id: "p" }, "children", fk.id, [{ id: "a" }, { id: "b" }]))
        .rejects.toMatchObject({ status: 400 });
      expect(await fixture.children()).toEqual([{ id: "a", parentId: "p" }, { id: "b", parentId: null }]);
      expect(fixture.trace.sql.some(item => item.sql === "ROLLBACK")).toBe(true);
    }
    finally { await fixture.db.close(); }
  });
});
