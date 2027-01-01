import { resultValue } from "./result-value.ts";
import { createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import { parseTableMetadata } from "../src/api/domain/parseTableMetadata.ts";
import { createPostgresDb } from "./postgres-db.ts";
import { EntityAuthorizationService } from "../src/api/app/services/EntityAuthorizationService.ts";
import { EntityService } from "../src/api/app/services/EntityService.ts";
import { createEntitySchemaService } from "./entity-schema-service.ts";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds.ts";
import type { EntityTypeMetadata, SaveEntityInstruction } from "../src/app/domain.ts";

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
        type: { kind: "text" },
        primaryKey: name === "id" ? 1 : 0,
        notNull: true,
        defaultValue: null,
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
    expect(parseTableMetadata([entity(comment)])).toMatchObject({ ok: false, error: { code: "invalid_binding_declaration", details: { table: "documents" }, message: expect.stringMatching(/Invalid @bind on documents:/) } });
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
      const entitySchemas = createEntitySchemaService(db);
      const document = (await entitySchemas.load()).getEntityTypeOrThrow("Document");
      const trace = { steps: [], sql: [], authorization: [] };
      const service = new EntityService(db.withTrace(trace), entitySchemas);
      const authz = new EntityAuthorizationService(defaultSeeds.users[1], "rebac", trace, () =>
        createMongoAbility([{ action: "manage", subject: "all" }]));
      const save = (instruction: SaveEntityInstruction) =>
        service.save(document.name, instruction, authz);
      const saved = resultValue(await save({
        action: "create",
        data: { title: "Bound" },
      }));
      expect(saved.props).toMatchObject({ tenantId: "tenant-2", owner: "noah" });
      await expect(save({
        action: "create",
        data: { title: "Spoofed", owner: "alice" },
      })).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"owner\"") } });
      await expect(save({
        action: "update",
        key: { id: saved.props.id },
        data: { owner: "alice" },
      })).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining("Bound field \"owner\"") } });
      await expect(save({
        action: "update",
        key: { id: saved.props.id },
        data: { title: "Edited" },
      })).resolves.toMatchObject({ ok: true, value: { props: { title: "Edited", tenantId: "tenant-2", owner: "noah" } } });
      expect(document.withBoundValues({ title: "Anonymous" })).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining("require an acting user") },
      });
    }
    finally {
      await db.close();
    }
  });
});
