import { expect, it } from "vitest";
import { createPostgresApi } from "../src/api/postgres-routes";
import { PostgresSessions } from "../src/api/db/postgres-sessions";
import type { ExecutionTrace } from "../src/api/trace";

it("runs PostgreSQL requests and restores the exported SQL", async () => {
  const snapshots = new Map<string, Uint8Array>();
  const sessions = new PostgresSessions({
    read: async key => snapshots.get(key),
    write: async (key, value) => {
      snapshots.set(key, value);
    },
    clear: async () => snapshots.clear(),
  });
  const api = createPostgresApi("/api", sessions);
  const request = async (path: string, method = "GET", data?: unknown) => {
    const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
    return api.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "test",
          "x-playground-scenario": "abac",
          "x-playground-identity": "eli",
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
  const created = await request("/entities/Workspace", "POST", {
    name: "New",
    tenantId: "tenant-1",
  });
  expect(created.status, await created.clone().text()).toBe(201);
  const generated = (await created.json()).id;
  expect(generated).toMatch(/^[a-f0-9-]{36}$/);
  const explicit = await request("/entities/Workspace", "POST", {
    id: "named",
    name: "Named",
    tenantId: "tenant-1",
  });
  expect(explicit.status).toBe(201);
  expect((await explicit.json()).id).toBe("named");
  const duplicate = await request("/entities/Workspace", "POST", {
    id: "named",
    name: "Duplicate",
    tenantId: "tenant-1",
  });
  expect(duplicate.status).toBe(400);
  const key = encodeURIComponent(JSON.stringify({ id: generated }));
  expect(
    (
      await request(`/entities/Workspace/${key}`, "PATCH", {
        id: "changed",
        name: "Changed",
      })
    ).status,
  ).toBe(400);
  expect(
    await (await request(`/entities/Workspace/${key}`)).json(),
  ).toMatchObject({ name: "New" });
  const dump = await request("/database");
  expect(dump.headers.get("content-type")).toContain("application/sql");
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

it("updates declared relations atomically and hides unreadable assignments", async () => {
  const snapshots = new Map<string, Uint8Array>();
  const sessions = new PostgresSessions({
    read: async key => snapshots.get(key),
    write: async (key, value) => {
      snapshots.set(key, value);
    },
    clear: async () => snapshots.clear(),
  });
  const { findScenario } = await import("../src/scenarios");
  const scenario = findScenario("abac")!;
  const sql = `CREATE TABLE teams (id text primary key default gen_random_uuid()::text, name text not null);
CREATE TABLE team_members (team_id text references teams(id), user_id text references users(id), primary key (team_id, user_id));
-- @relation teams.members -> users via team_members(team_id, user_id)`;
  await sessions.apply("test", scenario, sql, {
    users: [
      {
        id: "alice",
        name: "Alice",
        role: "projectAdmin",
        tenantId: "tenant-1",
      },
      { id: "noah", name: "Noah", role: "projectAdmin", tenantId: "tenant-2" },
    ],
    teams: [{ id: "team", name: "Team" }],
    team_members: [
      { team_id: "team", user_id: "alice" },
      { team_id: "team", user_id: "noah" },
    ],
  });
  const api = createPostgresApi("/api", sessions);
  const req = async (path: string, method = "GET", data?: unknown) =>
    api.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "test",
          "x-playground-scenario": "abac",
          "x-playground-identity": "alice",
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      { trace: { sql: [], steps: [], authorization: [] } },
    );
  const policy = `export function rulesFor(user) { const { can, build } = new AbilityBuilder(createMongoAbility); can('manage', 'Team'); can('manage', 'TeamMember'); can('read', 'User', { tenantId: user.tenantId }); return build(); }`;
  const saved = await req("/ability", "PUT", { source: policy });
  expect(saved.status, await saved.clone().text()).toBe(200);
  const path = `/entities/teams/${encodeURIComponent(JSON.stringify({ id: "team" }))}`;
  const read = await req(path);
  expect(await read.json()).toMatchObject({
    members: [{ id: "alice" }],
    $restrictedRelations: ["members"],
  });
  const denied = await req(path, "PATCH", { name: "Changed", members: [] });
  expect(denied.status).toBe(403);
  const unchanged = await req(path);
  expect(await unchanged.json()).toMatchObject({ name: "Team" });
  const update = await req(path, "PATCH", { name: "Changed" });
  expect(update.status, await update.clone().text()).toBe(200);
  for (const members of ["alice", ["alice", "alice"], ["missing"], [{}]]) {
    const invalid = await req(path, "PATCH", {
      name: "Must roll back",
      members,
    });
    expect(invalid.status).toBe(400);
    expect(await (await req(path)).json()).toMatchObject({
      name: "Changed",
      $restrictedRelations: ["members"],
    });
  }
  const unrestricted = policy.replace(
    "can('read', 'User', { tenantId: user.tenantId })",
    "can('read', 'User')",
  );
  expect((await req("/ability", "PUT", { source: unrestricted })).status).toBe(
    200,
  );
  const clear = await req(path, "PATCH", { members: [] });
  expect(clear.status, await clear.clone().text()).toBe(200);
  expect(await clear.json()).toMatchObject({ members: [] });
  const assign = await req(path, "PATCH", {
    members: [{ id: "alice" }, { id: "noah" }],
  });
  expect(assign.status, await assign.clone().text()).toBe(200);
  expect((await assign.json()).members).toEqual(
    expect.arrayContaining([{ id: "alice" }, { id: "noah" }]),
  );
  const created = await req("/entities/teams", "POST", {
    name: "New",
    members: ["alice", "noah"],
  });
  expect(created.status, await created.clone().text()).toBe(201);
  expect(await created.json()).toMatchObject({
    name: "New",
    members: [{ id: "alice" }, { id: "noah" }],
  });
  const invalidCreate = await req("/entities/teams", "POST", {
    name: "Rejected",
    members: ["missing"],
  });
  expect(invalidCreate.status).toBe(400);
  expect(
    (await (await req("/entities/teams")).json()).map(
      (row: { name: string }) => row.name,
    ),
  ).not.toContain("Rejected");
}, 30000);

it("runs tenant and relationship predicates using PostgreSQL", async () => {
  const snapshots = new Map<string, Uint8Array>();
  const sessions = new PostgresSessions({
    read: async key => snapshots.get(key),
    write: async (key, value) => {
      snapshots.set(key, value);
    },
    clear: async () => snapshots.clear(),
  });
  const api = createPostgresApi("/api", sessions);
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
  const project = encodeURIComponent(JSON.stringify({ id: "atlas" }));
  const updated = await api.fetch(
    new Request(`http://localhost/api/entities/projects/${project}`, {
      method: "PATCH",
      headers: {
        "x-playground-session": "test",
        "x-playground-scenario": "rebac",
        "x-playground-identity": "alice",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "Allowed" }),
    }),
    { trace: { sql: [], steps: [], authorization: [] } },
  );
  expect(updated.status, await updated.clone().text()).toBe(200);
}, 30000);
