import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import initSqlJs from "sql.js";
import { expect, it } from "vitest";
import { createData, defaultSeeds } from "../src/api/db/default-data";
import { introspect } from "../src/api/db/model";
import { createDbAdapter } from "../src/api/db/createDbAdapter";
import { traceAuthorization } from "../src/api/services/authorization";
import { entitiesService } from "../src/api/services/entities";
import type { ExecutionTrace } from "../src/api/trace";

const sqlite = await initSqlJs();
const schema = `CREATE TABLE parents (id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE children (id TEXT PRIMARY KEY, name TEXT, parentId TEXT REFERENCES parents(id));`;
const seeds = { users: defaultSeeds.users, parents: [{ id: "p", name: "Parent" }], children: [{ id: "a", name: "A", parentId: "p" }, { id: "b", name: "B", parentId: null }] };

function setup(sql = schema, records: Record<string, Record<string, unknown>[]> = seeds) {
  const db = new sqlite.Database();
  createData(db, sql, records);
  const model = introspect(db);
  const trace: ExecutionTrace = { steps: [], sql: [], authorization: [] };
  const q = createDbAdapter(db, trace.sql);
  const entity = (name: string) => model.entities.find(item => item.table === name)!;
  const use = (deny = false) => {
    const { can, cannot, build } = new AbilityBuilder(createMongoAbility);
    can("read", ["Parent", "Child"]);
    can("update", "Child");
    can("create", "Child");
    if (deny) cannot("update", "Child", { id: "a" });
    const ability = build();
    return entitiesService(db, q, model, traceAuthorization("abac", trace, model), ability, defaultSeeds.users[0] as never, () => {});
  };
  return { db, model, trace, entity, use };
}

it("checks every changed child and leaves the collection intact on denial", () => {
  const fixture = setup();
  try {
    const fk = fixture.entity("children").foreignKeys[0].id;
    const denied = fixture.use(true).assign("parents", { id: "p" }, "children", fk, [{ id: "b" }]);
    expect(denied).toMatchObject({ ok: false, value: { kind: "forbidden" } });
    expect(fixture.db.exec("SELECT id, parentId FROM children ORDER BY id")[0].values).toEqual([["a", "p"], ["b", null]]);
    expect(fixture.trace.authorization.filter(item => item.stage === "object").length).toBeGreaterThan(0);
    const allowed = fixture.use().assign("parents", { id: "p" }, "children", fk, [{ id: "b" }]);
    expect(allowed.ok).toBe(true);
    expect(fixture.db.exec("SELECT id, parentId FROM children ORDER BY id")[0].values).toEqual([["a", null], ["b", "p"]]);
    expect(fixture.trace.sql.some(item => item.sql === "COMMIT")).toBe(true);
  }
  finally { fixture.db.close(); }
});

it("rejects changing an existing id without changing other fields", () => {
  const fixture = setup();
  try {
    const result = fixture.use().update("children", { id: "a" }, { id: "new", name: "Changed" });
    expect(result).toMatchObject({ ok: false, value: { kind: "invalid" } });
    expect(fixture.db.exec("SELECT id, name FROM children WHERE id = 'a'")[0].values)
      .toEqual([["a", "A"]]);
  }
  finally { fixture.db.close(); }
});

it("returns a database-generated id on create and accepts an explicit id", () => {
  const fixture = setup(schema.replace("id TEXT PRIMARY KEY, name TEXT, parentId", "id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))), name TEXT, parentId"));
  try {
    const generated = fixture.use().create("children", { name: "Generated" });
    expect(generated.ok).toBe(true);
    if (generated.ok) expect(generated.value.id).toMatch(/^[a-f0-9]{32}$/);
    const explicit = fixture.use().create("children", { id: "named", name: "Named" });
    expect(explicit).toMatchObject({ ok: true, value: { id: "named" } });
    expect(fixture.use().create("children", { id: "named", name: "Duplicate" }))
      .toMatchObject({ ok: false, value: { kind: "invalid" } });
  }
  finally { fixture.db.close(); }
});

it("rolls back a collection update when a UNIQUE foreign key rejects it", () => {
  const fixture = setup(schema.replace("parentId TEXT REFERENCES", "parentId TEXT UNIQUE REFERENCES"));
  try {
    const fk = fixture.entity("children").foreignKeys[0];
    expect(fk.unique).toBe(true);
    const result = fixture.use().assign("parents", { id: "p" }, "children", fk.id, [{ id: "a" }, { id: "b" }]);
    expect(result).toMatchObject({ ok: false, value: { kind: "invalid" } });
    expect(fixture.db.exec("SELECT id, parentId FROM children ORDER BY id")[0].values).toEqual([["a", "p"], ["b", null]]);
    expect(fixture.trace.sql.some(item => item.sql === "ROLLBACK")).toBe(true);
  }
  finally { fixture.db.close(); }
});
