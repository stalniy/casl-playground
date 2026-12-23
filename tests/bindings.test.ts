import { describe, expect, it } from "vitest";
import { parseBindings } from "../src/api/db/bindings";
import { parseEmbeddings } from "../src/api/db/embeddings";
import { createDbAdapter } from "../src/api/db/createDbAdapter";
import { createPostgresDb } from "../src/api/db/postgres-schema";
import { entityRepository } from "../src/api/repositories/entity-repository";
import { findEntitySchema } from "../src/api/repositories/entity-schema-repository";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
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
    const type = entity("Description @bind(\"tenantId\" = user.tenantId, OWNER = user.id, \"@embed\" = user.name)");
    parseEmbeddings([type]);
    parseBindings([type]);
    expect(type.bindings).toEqual([
      { column: "tenantId", userField: "tenantId" },
      { column: "owner", userField: "id" },
      { column: "@embed", userField: "name" },
    ]);
  });

  it.each([
    "@bind()",
    "@bind(owner = user.id,)",
    "@bind(owner = user.id",
    "@bind(owner = parent.id)",
    "@bind(owner = user.unknown)",
    "@bind(missing = user.id)",
    "@bind(owner = user.id, OWNER = user.name)",
    "@bind(owner = user.id) @bind(id = user.id)",
  ])("rejects invalid declarations: %s", (comment) => {
    expect(() => parseBindings([entity(comment)])).toThrow(/Invalid @bind on documents:/);
  });

  it("assigns all configured fields and prevents changes even with unrestricted writes", async () => {
    const db = await createPostgresDb(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        "tenantId" TEXT NOT NULL,
        owner TEXT NOT NULL REFERENCES users(id),
        title TEXT NOT NULL
      );
      COMMENT ON TABLE documents IS '@bind("tenantId" = user.tenantId, owner = user.id)';
    `, { users: defaultSeeds.users });
    try {
      const schema = await findEntitySchema(db);
      const document = schema.getEntityTypeOrThrow("Document");
      const adapter = createDbAdapter(db, { steps: [], sql: [], authorization: [] });
      const repo = entityRepository(adapter, schema, defaultSeeds.users[1]);
      const saved = await repo.createAggregateRoot(document, {
        action: "create",
        data: { title: "Bound" },
      });
      expect(saved).toMatchObject({ tenantId: "tenant-2", owner: "noah" });
      await expect(repo.createAggregateRoot(document, {
        action: "create",
        data: { title: "Spoofed", owner: "alice" },
      })).rejects.toThrow("Bound field \"owner\"");
      await expect(repo.updateAggregateRoot(document, {
        action: "update",
        key: { id: saved.id },
        data: { owner: "alice" },
      })).rejects.toThrow("Bound field \"owner\"");
      await expect(repo.updateAggregateRoot(document, {
        action: "update",
        key: { id: saved.id },
        data: { title: "Edited" },
      })).resolves.toMatchObject({ title: "Edited", tenantId: "tenant-2", owner: "noah" });
      await expect(entityRepository(adapter, schema).createAggregateRoot(document, {
        action: "create",
        data: { title: "Anonymous" },
      })).rejects.toThrow("require an acting user");
    }
    finally {
      await db.close();
    }
  });
});
