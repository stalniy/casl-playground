import { resultValue } from "./result-value";
import { describe, expect, it } from "vitest";
import { parseTableMetadata } from "../src/api/domain/parseTableMetadata";
import { createPostgresDb } from "./postgres-db";
import { EntityRepository } from "../src/api/infra/repositories/EntityRepository";
import { EntitySchemaRepository } from "../src/api/infra/repositories/EntitySchemaRepository";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import type { EntityTypeMetadata } from "../src/app/domain";

describe("Field bindings", () => {
  function entity(comment: string): EntityTypeMetadata {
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
      const schema = resultValue(await new EntitySchemaRepository(db).findEntitySchema());
      const document = schema.getEntityTypeOrThrow("Document");
      const adapter = db.withTrace({ steps: [], sql: [], authorization: [] });
      const repo = new EntityRepository(adapter);
      const user = defaultSeeds.users[1];
      const saved = resultValue(await repo.createAggregateRoot(document, {
        action: "create",
        data: { title: "Bound" },
      }, user));
      expect(saved.props).toMatchObject({ tenantId: "tenant-2", owner: "noah" });
      await expect(repo.createAggregateRoot(document, {
        action: "create",
        data: { title: "Spoofed", owner: "alice" },
      }, user)).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"owner\"") } });
      await expect(repo.updateAggregateRoot(document, {
        action: "update",
        key: { id: saved.props.id },
        data: { owner: "alice" },
      }, user)).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"owner\"") } });
      await expect(repo.updateAggregateRoot(document, {
        action: "update",
        key: { id: saved.props.id },
        data: { title: "Edited" },
      }, user)).resolves.toMatchObject({ ok: true, value: { props: { title: "Edited", tenantId: "tenant-2", owner: "noah" } } });
      await expect(repo.createAggregateRoot(document, {
        action: "create",
        data: { title: "Anonymous" },
      })).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("require an acting user") } });
    }
    finally {
      await db.close();
    }
  });
});
