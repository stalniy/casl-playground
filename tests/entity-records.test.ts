import { describe, expect, it, vi } from "vitest";
import type { EntityTypeMetadata, Row } from "../src/app/domain.ts";
import { EntityRecords, type ListRecords } from "../src/ui/pm-app/entity-records.ts";

describe(EntityRecords.name, () => {
  it("discards a late response from the previous entity", async () => {
    const { records, projects, users, list } = setup();
    let resolve!: (rows: Row[]) => void;
    list.mockImplementationOnce(() => new Promise((done) => {
      resolve = done;
    }));
    list.mockResolvedValueOnce([{ id: "alice" }]);

    const first = records.select(projects.table);
    const signal = list.mock.calls[0][2];
    await records.select(users.table);

    expect(signal.aborted).toBe(true);
    expect(records.selected).toBe(users.table);
    expect(records.records.users).toEqual([{ id: "alice" }]);
    resolve([{ id: "atlas" }]);
    await first;

    expect(records.records).toEqual({ projects: [], users: [{ id: "alice" }] });
    expect(records.loading).toBe(false);
  });

  it("reports a navigation failure and retries the selected entity", async () => {
    const { records, projects, list } = setup();
    list.mockRejectedValueOnce(new Error("Records unavailable"));
    list.mockResolvedValueOnce([{ id: "atlas" }]);

    await records.select(projects.table);

    expect(records.error).toBe("Records unavailable");
    expect(records.records).toEqual({});
    expect(records.loading).toBe(false);

    await records.select(projects.table);

    expect(records.error).toBe("");
    expect(records.records.projects).toEqual([{ id: "atlas" }]);
    expect(records.loading).toBe(false);
  });
});

function setup() {
  const projects: EntityTypeMetadata = {
    table: "projects",
    name: "Project",
    key: ["id"],
    columns: [],
    foreignKeys: [],
  };
  const users: EntityTypeMetadata = {
    table: "users",
    name: "User",
    key: ["id"],
    columns: [],
    foreignKeys: [],
  };
  const list = vi.fn<ListRecords>();
  const records = new EntityRecords({
    source: () => ({
      entities: [projects, users],
      rootEntityTypes: [projects, users],
      scope: "test",
      blocked: false,
      listRecords: list,
    }),
    refreshing: () => false,
    hasError: () => false,
    clearError: () => {},
    update: () => {},
  });
  return { records, projects, users, list };
}
