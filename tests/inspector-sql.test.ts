import { describe, expect, it } from "vitest";
import { formatInspectorSql } from "../src/ui/request-inspector/format-sql.ts";

describe(formatInspectorSql.name, () => {
  it("keeps clauses compact and indents conditions and subqueries", () => {
    const sql = "SELECT id, name FROM projects WHERE active = ? AND EXISTS (SELECT 1 FROM members WHERE role = ? AND userId = ?)";

    expect(formatInspectorSql(sql)).toBe([
      "SELECT id, name",
      "FROM projects",
      "WHERE active = ?",
      "   AND EXISTS (",
      "      SELECT 1",
      "      FROM members",
      "      WHERE role = ?",
      "         AND userId = ?",
      "   )",
    ].join("\n"));
  });

  it("distinguishes predicate operators from clause boundaries", () => {
    expect(formatInspectorSql("DELETE FROM projects WHERE rank BETWEEN 1 AND 5 AND name IS DISTINCT FROM ?"))
      .toBe("DELETE\nFROM projects\nWHERE rank BETWEEN 1 AND 5\n   AND name IS DISTINCT FROM ?");
  });

  it("preserves newlines inside quoted text and after line comments", () => {
    expect(formatInspectorSql("SELECT (1 -- keep the closing parenthesis\n), 'FROM\nWHERE' FROM [a,\nb]"))
      .toBe("SELECT (\n   1 -- keep the closing parenthesis\n), 'FROM\nWHERE'\nFROM [a,\nb]");
  });

  it("indents nested JSONB permission objects with one key-value pair per line", () => {
    const sql = [
      "SELECT jsonb_build_object(",
      "'read', jsonb_build_object('allowed', COALESCE((0 = 1), false), 'defaultFieldAllowed', COALESCE((0 = 1), false), 'fields', '{}'::jsonb), ",
      "'update', jsonb_build_object('allowed', COALESCE((0 = 1), false), 'defaultFieldAllowed', COALESCE((0 = 1), false), 'fields', '{}'::jsonb), ",
      `'delete', COALESCE((0 = 1), false)) AS "$permissions" FROM projects`,
    ].join("");

    expect(formatInspectorSql(sql)).toBe([
      "SELECT jsonb_build_object(",
      "   'read', jsonb_build_object(",
      "      'allowed', COALESCE((0 = 1), false),",
      "      'defaultFieldAllowed', COALESCE((0 = 1), false),",
      "      'fields', '{}'::jsonb",
      "   ),",
      "   'update', jsonb_build_object(",
      "      'allowed', COALESCE((0 = 1), false),",
      "      'defaultFieldAllowed', COALESCE((0 = 1), false),",
      "      'fields', '{}'::jsonb",
      "   ),",
      "   'delete', COALESCE((0 = 1), false)",
      `) AS "$permissions"`,
      "FROM projects",
    ].join("\n"));
  });

  it("ignores commas in JSON object values and keeps empty calls compact", () => {
    const sql = String.raw`SELECT JSON_BUILD_OBJECT('text,key', $tag$a, b (c)$tag$, 'escaped', E'it\'s, fine', 'items', ARRAY[1, 2]), json_build_object()`;

    expect(formatInspectorSql(sql)).toBe([
      "SELECT JSON_BUILD_OBJECT(",
      "   'text,key', $tag$a, b (c)$tag$,",
      String.raw`   'escaped', E'it\'s, fine',`,
      "   'items', ARRAY[1, 2]",
      "), json_build_object()",
    ].join("\n"));
  });
});
