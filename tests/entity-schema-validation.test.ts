import { invalidInput } from "../src/api/domain/errors.ts";
import { describe, expect, it } from "vitest";
import { validatePlaygroundEntityTypes } from "../src/api/domain/EntitySchema.ts";
import { failure } from "../src/api/domain/result.ts";
import type { EntityTypeMetadata } from "../src/app/domain.ts";

describe(validatePlaygroundEntityTypes.name, () => {
  it("rejects a table without a primary key", () => {
    const notes: EntityTypeMetadata = {
      table: "notes",
      name: "Note",
      columns: [{ name: "body", type: { kind: "text" }, notNull: false, primaryKey: 0, defaultValue: null }],
      key: [],
      foreignKeys: [],
    };

    expect(validatePlaygroundEntityTypes([userMetadata(), notes])).toEqual(
      failure(invalidInput({
        code: "primary_key_required",
        table: "notes",
        message: "Table notes requires a primary key.",
      })),
    );
  });

  it("rejects tables with the same resolved entity name", () => {
    const users = userMetadata();
    expect(validatePlaygroundEntityTypes([users, { ...users, table: "user" }])).toEqual(
      failure(invalidInput({ code: "entity_name_collision", message: "Entity table names must resolve to distinct entity names." })),
    );
  });

  it("rejects a missing users table even if another table resolves to User", () => {
    expect(validatePlaygroundEntityTypes([{ ...userMetadata(), table: "user" }])).toEqual(
      failure(invalidInput({ code: "incompatible_users_table_structure", message: "The built-in users table must retain its identity fields and primary key." })),
    );
  });

  it("rejects users without all required identity columns", () => {
    const users = userMetadata();
    users.columns = users.columns.filter(column => column.name !== "tenantId");
    expect(validatePlaygroundEntityTypes([users])).toEqual(
      failure(invalidInput({ code: "incompatible_users_table_structure", message: "The built-in users table must retain its identity fields and primary key." })),
    );
  });

  it.each([{ key: ["name"] }, { key: ["id", "tenantId"] }])("rejects a users primary key of $key", ({ key }) => {
    expect(validatePlaygroundEntityTypes([{ ...userMetadata(), key }])).toEqual(
      failure(invalidInput({ code: "incompatible_users_table_structure", message: "The built-in users table must retain its identity fields and primary key." })),
    );
  });
});

function userMetadata(): EntityTypeMetadata {
  return {
    table: "users",
    name: "User",
    columns: ["id", "name", "role", "tenantId"].map(name => ({
      name,
      type: { kind: "text" },
      notNull: true,
      primaryKey: name === "id" ? 1 : 0,
      defaultValue: null,
    })),
    key: ["id"],
    foreignKeys: [],
  };
}
