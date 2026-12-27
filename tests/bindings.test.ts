import { resultValue } from "./result-value";
import { describe, expect, it } from "vitest";
import { parseTableMetadata } from "../src/api/infrastructure/db/parseTableMetadata";
import { createDbAdapter } from "../src/api/infrastructure/db/createDbAdapter";
import { createPostgresDb } from "../src/api/infrastructure/db/postgres-schema";
import { entityRepository } from "../src/api/infrastructure/repositories/entity-repository";
import { findEntitySchema } from "../src/api/infrastructure/repositories/entity-schema-repository";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import type { EntityType } from "../src/app/domain";

describe("Field bindings", () => {
  function entity(comment: string): EntityType {
    return {
      name: "Document",
      table: "documents",
      comment,
      key: ["id"],
      foreignKeys: [],
      columns: ["id", "tenantId", "owner", "@embed"].map(name => ({
        name,
        type: "text",
        primaryKey: name === "id" ? 1 : 0,
        notNull: true,
        defaultValue: null,
        enumValues: null,
      })),
    };
  }

  it("parses multiple bindings and SQL identifiers", () => {
    const type = entity("Description @bind(\"tenantId\" = actor.tenantId, OWNER = actor.id, \"@embed\" = actor.name)");
    resultValue(parseTableMetadata([type]));
    expect(type.bindings).toEqual([
      { column: "tenantId", userField: "tenantId" },
      { column: "owner", userField: "id" },
      { column: "@embed", userField: "name" },
    ]);
  });

  it.each([
    "@bind()",
    "@bind(owner = actor.id,)",
    "@bind(owner = actor.id",
    "@bind(owner = parent.id)",
    "@bind(owner = actor.unknown)",
    "@bind(missing = actor.id)",
    "@bind(owner = actor.id, OWNER = actor.name)",
    "@bind(owner = actor.id) @bind(id = actor.id)",
  ])("rejects invalid declarations: %s", (comment: string) => {
    expect(parseTableMetadata([entity(comment)])).toMatchObject({ ok: false, error: { kind: "invalid", message: expect.stringMatching(/Invalid @bind on documents:/) } });
  });

  it("assigns all configured fields and prevents changes even with unrestricted writes", async () => {
    const db = resultValue(await createPostgresDb(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        "tenantId" TEXT NOT NULL,
        owner TEXT NOT NULL REFERENCES users(id),
        title TEXT NOT NULL
      );
      COMMENT ON TABLE documents IS '@bind("tenantId" = actor.tenantId, owner = actor.id)';
    `, { users: defaultSeeds.users }));
    try {
      const schema = resultValue(await findEntitySchema(db));
      const document = schema.getEntityTypeOrThrow("Document");
      const adapter = createDbAdapter(db, { steps: [], sql: [], authorization: [] });
      const repo = entityRepository(adapter, schema, defaultSeeds.users[1]);
      const saved = resultValue(await repo.createAggregateRoot(document, {
        action: "create",
        data: { title: "Bound" },
      }));
      expect(saved).toMatchObject({ tenantId: "tenant-2", owner: "noah" });
      await expect(repo.createAggregateRoot(document, {
        action: "create",
        data: { title: "Spoofed", owner: "alice" },
      })).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"owner\"") } });
      await expect(repo.updateAggregateRoot(document, {
        action: "update",
        key: { id: saved.id },
        data: { owner: "alice" },
      })).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"owner\"") } });
      await expect(repo.updateAggregateRoot(document, {
        action: "update",
        key: { id: saved.id },
        data: { title: "Edited" },
      })).resolves.toMatchObject({ ok: true, value: { title: "Edited", tenantId: "tenant-2", owner: "noah" } });
      await expect(entityRepository(adapter, schema).createAggregateRoot(document, {
        action: "create",
        data: { title: "Anonymous" },
      })).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("require an acting user") } });
    }
    finally {
      await db.close();
    }
  });
});
