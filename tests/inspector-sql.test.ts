import { describe, expect, it } from "vitest";
import { formatInspectorSql } from "../src/components/request-inspector/format-sql";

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
});
