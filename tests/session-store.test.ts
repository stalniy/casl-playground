import { describe, expect, it } from "vitest";
import { SessionStore } from "../src/api/infra/SessionStore.ts";

describe(SessionStore.name, () => {
  it("evicts the oldest inserted entry when capacity is exceeded", () => {
    const store = new SessionStore<{ numbers: number }>({ numbers: 2 });
    store.set("numbers", "first", 1);
    store.set("numbers", "second", 2);
    expect(store.get("numbers", "first")).toBe(1);
    store.set("numbers", "first", 10);
    store.set("numbers", "third", 3);

    expect(store.get("numbers", "first")).toBeUndefined();
    expect(store.get("numbers", "second")).toBe(2);
    expect(store.get("numbers", "third")).toBe(3);
    store.set("numbers", "fourth", 4);
    expect(store.get("numbers", "second")).toBeUndefined();
    expect(store.get("numbers", "third")).toBe(3);
    expect(store.get("numbers", "fourth")).toBe(4);
  });

  it("uses independent storage and capacities for each namespace", () => {
    const store = new SessionStore<{ names: string | null; numbers: number }>({
      names: 1,
      numbers: 2,
    });
    store.set("names", "first", "Alice");
    store.set("numbers", "first", 1);
    store.set("numbers", "second", 2);
    store.set("names", "second", null);

    expect(store.get("names", "first")).toBeUndefined();
    expect(store.get("names", "second")).toBeNull();
    expect(store.get("numbers", "first")).toBe(1);
    expect(store.get("numbers", "second")).toBe(2);

    store.set("numbers", "third", 3);
    expect(store.get("numbers", "first")).toBeUndefined();
    expect(store.get("names", "second")).toBeNull();
    store.delete("numbers", "second");
    store.clear("names");
    expect(store.get("names", "second")).toBeUndefined();
    expect(store.get("numbers", "second")).toBeUndefined();
    expect(store.get("numbers", "third")).toBe(3);
  });

  it("retains no entries in a zero-capacity namespace", () => {
    const store = new SessionStore<{ numbers: number }>({ numbers: 0 });
    store.set("numbers", "first", 1);
    expect(store.get("numbers", "first")).toBeUndefined();
  });
});
