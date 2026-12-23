import { describe, expect, it } from "vitest";
import { createApi } from "../src/api/routes";
import { PostgresSessions } from "../src/api/db/postgres-sessions";
import { postgresDefaultSql, readonlyDefaultSql } from "../src/api/db/postgres-schema";
import type { ExecutionTrace } from "../src/api/trace";

describe("PostgreSQL API", () => {
  it("runs PostgreSQL requests and restores the exported SQL", async () => {
    const snapshots = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    const sessions = new PostgresSessions({
      read: async key => snapshots.get(key),
      revision: async (key: string) => revisions.get(key),
      write: async (key, value) => {
        snapshots.set(key, value);
        const revision = crypto.randomUUID();
        revisions.set(key, revision);
        return revision;
      },
      clear: async () => {
        snapshots.clear();
        revisions.clear();
      },
    });
    const api = createApi("/api", sessions);
    const request = async (path: string, method = "GET", data?: unknown, identity = "eli") => {
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      return api.fetch(
        new Request(`http://localhost/api${path}`, {
          method,
          headers: {
            "x-playground-session": "test",
            "x-playground-scenario": "abac",
            "x-playground-identity": identity,
            "content-type": "application/json",
          },
          ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        }),
        { trace },
      );
    };
    const list = await request("/entities/Project");
    expect(list.status, await list.clone().text()).toBe(200);
    expect(await list.json()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "atlas" })]),
    );
    const users = await (await request("/entities/User")).json();
    expect(users).toEqual(expect.arrayContaining([expect.objectContaining({ id: "alice" })]));
    expect(await (await request("/entities/users")).json()).toEqual(users);
    const directory = await request("/users", "GET", undefined, "unknown");
    expect(directory.status).toBe(200);
    expect(await directory.json()).toEqual({
      users: expect.arrayContaining([expect.objectContaining({ id: "alice" })]),
      tenants: ["tenant-1", "tenant-2"],
    });

    const modelResult = await request("/model", "GET", undefined, "unknown");
    expect(modelResult.status, await modelResult.clone().text()).toBe(200);

    expect(await modelResult.json()).toMatchObject({
      sql: postgresDefaultSql,
      readonlySql: readonlyDefaultSql,
    });

    const abilityResult = await request("/ability", "GET", undefined, "unknown");
    expect(abilityResult.status, await abilityResult.clone().text()).toBe(400);

    const abilityResult2 = await request("/ability", "GET", undefined, "alice");
    expect(abilityResult2.status, await abilityResult2.clone().text()).toBe(200);

    for (const path of ["/entities/Project", "/database"]) {
      const unknownIdentity = await request(path, "GET", undefined, "unknown");
      expect(unknownIdentity.status).toBe(400);
      expect(await unknownIdentity.json()).toEqual({ error: "Unknown simulated identity." });
    }
    const created = await request("/entities/Workspace", "PUT", {
      action: "create",
      data: {
        name: "New",
        tenantId: "tenant-1",
      },
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const generated = (await created.json()).id;
    expect(generated).toMatch(/^[a-f0-9-]{36}$/);
    const explicit = await request("/entities/Workspace", "PUT", {
      action: "create",
      data: {
        id: "named",
        name: "Named",
        tenantId: "tenant-1",
      },
    });
    expect(explicit.status).toBe(200);
    expect((await explicit.json()).id).toBe("named");
    const duplicate = await request("/entities/Workspace", "PUT", {
      action: "create",
      data: {
        id: "named",
        name: "Duplicate",
        tenantId: "tenant-1",
      },
    });
    expect(duplicate.status).toBe(400);
    const key = encodeURIComponent(JSON.stringify({ id: generated }));
    expect(
      (
        await request("/entities/Workspace", "PUT", {
          action: "update",
          key: { id: generated },
          data: {
            id: "changed",
            name: "Changed",
          },
        })
      ).status,
    ).toBe(400);
    expect(
      await (await request(`/entities/Workspace/${key}`)).json(),
    ).toMatchObject({ name: "New" });
    await sessions.use("test", async (db) => {
      await db.query("SET application_name = 'playground-test'");
    });
    const dump = await request("/database");
    expect(dump.headers.get("content-type")).toContain("application/sql");
    await sessions.use("test", async (db) => {
      expect(db.isInTransaction()).toBe(false);
      expect((await db.query("SHOW application_name")).rows)
        .toEqual([{ application_name: "playground-test" }]);
      expect((await db.query("SHOW row_security")).rows).toEqual([{ row_security: "on" }]);
    });
    const afterExport = await request("/entities/Workspace", "PUT", {
      action: "create",
      data: {
        id: "after-export",
        name: "After export",
        tenantId: "tenant-1",
      },
    });
    expect(afterExport.status, await afterExport.clone().text()).toBe(200);
    const { PGlite } = await import("@electric-sql/pglite");
    const db = await PGlite.create();
    try {
      await db.exec(await dump.text());
      expect((await db.query("SELECT * FROM workspaces")).rows).toHaveLength(5);
    }
    finally {
      await db.close();
    }
  }, 30000);

  it("runs tenant and relationship predicates using PostgreSQL", async () => {
    const snapshots = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    const sessions = new PostgresSessions({
      read: async key => snapshots.get(key),
      revision: async (key: string) => revisions.get(key),
      write: async (key, value) => {
        snapshots.set(key, value);
        const revision = crypto.randomUUID();
        revisions.set(key, revision);
        return revision;
      },
      clear: async () => {
        snapshots.clear();
        revisions.clear();
      },
    });
    const api = createApi("/api", sessions);
    for (const scenario of ["abac", "rebac"]) {
      const result = await api.fetch(
        new Request("http://localhost/api/entities/projects", {
          headers: {
            "x-playground-session": "test",
            "x-playground-scenario": scenario,
            "x-playground-identity": "alice",
          },
        }),
        { trace: { sql: [], steps: [], authorization: [] } },
      );
      expect(result.status, await result.clone().text()).toBe(200);
      expect((await result.json()).map((row: { id: string }) => row.id)).toEqual([
        "atlas",
        "beacon",
        "studio",
      ]);
    }
    const updateTrace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
    const updated = await api.fetch(
      new Request("http://localhost/api/entities/projects", {
        method: "PUT",
        headers: {
          "x-playground-session": "test",
          "x-playground-scenario": "rebac",
          "x-playground-identity": "alice",
          "content-type": "application/json",
        },
        body: JSON.stringify({ action: "update", key: { id: "atlas" }, data: { name: "Allowed" } }),
      }),
      { trace: updateTrace },
    );
    expect(updated.status, await updated.clone().text()).toBe(200);
    expect(updateTrace.authorization.every(check => check.stage === "sql-filter")).toBe(true);
    expect(updateTrace.authorization.map(check => check.action))
      .toEqual(["read", "update", "update", "update", "delete"]);
    expect(updateTrace.sql.some(statement => statement.sql.startsWith("SELECT EXISTS"))).toBe(true);
    expect(updateTrace.sql.some(statement => statement.sql.startsWith("UPDATE"))).toBe(true);
  }, 30000);
});
