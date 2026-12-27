import { describe, expect, it } from "vitest";
import { createApi } from "../src/api/createApi";
import { persistentSessions } from "./persistent-sessions";
import { postgresDefaultSql } from "../src/api/infrastructure/db/postgres-schema";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import type { ScenarioId } from "../src/app/domain";
import { scenarios } from "../src/app/scenarios";
import { compileAbilitySource } from "../src/api/application/compileAbilitySource";
import { defaultAbilitySource } from "../src/api/application/defaultAbilitySource";

const policy = (rules: string) => `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
export function defineAbility(user) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  ${rules}
  return build();
}`;

describe("Shared scenario database", () => {
  it("returns the effective source and evaluated rules for the selected scenario and identity", async () => {
    await using app = setup();
    for (const scenario of scenarios) {
      for (const user of defaultSeeds.users) {
        const response = await app.request(
          "/ability",
          scenario.id,
          "GET",
          undefined,
          "shared",
          user.id,
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
          source: scenario.abilitySource,
          edited: false,
          rules: compileAbilitySource(scenario.abilitySource)(user).rules,
        });
      }
    }
    const source = policy("can('read', 'Project', { tenantId: user.tenantId });");
    expect((await app.request("/ability", "abac", "PUT", { source })).status).toBe(200);
    for (const [identity, tenantId] of [["alice", "tenant-1"], ["noah", "tenant-2"]]) {
      const response = await app.request("/ability", "abac", "GET", undefined, "shared", identity);
      expect(await response.json()).toEqual({
        source,
        edited: true,
        rules: [{ action: "read", subject: "Project", conditions: { tenantId } }],
      });
    }
    expect((await app.request("/ability", "abac", "DELETE")).status).toBe(204);
    const scenario = scenarios.find(scenario => scenario.id === "abac")!;
    expect(await (await app.request("/ability")).json()).toEqual({
      source: scenario.abilitySource,
      edited: false,
      rules: compileAbilitySource(scenario.abilitySource)(defaultSeeds.users[0]).rules,
    });
  });

  it("shares edits while isolating saved policies, cached abilities, identities, and sessions", async () => {
    await using app = setup();
    const allowed = policy("can('manage', 'all');");
    const restricted = policy("can('read', 'Project', { tenantId: user.tenantId });");
    expect((await app.request("/ability", "abac", "PUT", { source: allowed })).status).toBe(200);
    expect((await app.request("/ability", "rbac", "PUT", { source: restricted })).status).toBe(200);
    const projects = async (scenario: ScenarioId, identity = "alice") => {
      const response = await app.request("/entities/Project", scenario, "GET", undefined, "shared", identity);
      expect(response.status).toBe(200);
      return await response.json() as { id: string; name: string; tenantId: string }[];
    };
    expect((await projects("abac")).some(row => row.tenantId === "tenant-2")).toBe(true);
    expect((await projects("rbac")).every(row => row.tenantId === "tenant-1")).toBe(true);
    expect((await projects("rbac", "noah")).every(row => row.tenantId === "tenant-2")).toBe(true);
    expect((await projects("abac")).some(row => row.tenantId === "tenant-2")).toBe(true);
    expect((await app.request("/entities/Project", "abac", "PUT", {
      action: "update",
      key: { id: "atlas" },
      data: { name: "Shared edit" },
    })).status).toBe(200);
    expect((await projects("rbac")).find(row => row.id === "atlas")?.name).toBe("Shared edit");
    await app.reload();
    expect((await projects("rbac")).find(row => row.id === "atlas")?.name).toBe("Shared edit");
    expect(await (await app.request("/ability", "abac")).json()).toMatchObject({ source: allowed, edited: true });
    expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: restricted, edited: true });
    expect((await app.request("/ability", "abac", "DELETE")).status).toBe(204);
    expect(await (await app.request("/ability", "abac")).json()).toMatchObject({
      source: defaultAbilitySource("abac"),
      edited: false,
    });
    expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: restricted, edited: true });
    expect((await projects("rbac")).find(row => row.id === "atlas")?.name).toBe("Shared edit");
    expect(await (await app.request("/ability", "rbac", "GET", undefined, "other")).json()).toMatchObject({
      source: defaultAbilitySource("rbac"),
      edited: false,
    });
    expect((await app.request("/reset", "abac", "POST")).status).toBe(404);
    const reset = await app.request("/reset-all", "abac", "POST");
    expect(reset.status).toBe(200);
    const { sessionId } = await reset.json();
    expect(sessionId).not.toBe("shared");
    expect(await (await app.request("/ability", "rbac", "GET", undefined, sessionId)).json()).toMatchObject({
      source: defaultAbilitySource("rbac"),
      edited: false,
    });
    const resetProjects = await (await app.request("/entities/Project", "abac", "GET", undefined, sessionId)).json();
    expect(resetProjects).toContainEqual(expect.objectContaining({ id: "atlas", name: "Atlas API" }));
    expect((await projects("abac")).find(row => row.id === "atlas")?.name).toBe("Shared edit");
    expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: restricted, edited: true });
  }, 30000);

  it("preserves every policy when replacing the shared schema, including policies needing edits", async () => {
    await using app = setup();
    const abac = policy("can('manage', 'all');");
    const rbac = policy("can('read', 'Project', { status: 'active' });");
    for (const [scenario, source] of [["abac", abac], ["rbac", rbac]] as const)
      expect((await app.request("/ability", scenario, "PUT", { source })).status).toBe(200);
    const sql = `${postgresDefaultSql}\nCREATE TABLE notes (code TEXT PRIMARY KEY, body TEXT);`;
    const applied = await app.request("/model", "abac", "PUT", { sql, seeds: defaultSeeds });
    expect(applied.status).toBe(200);
    const { sessionId, entities } = await applied.json();
    expect(sessionId).not.toBe("shared");
    expect(entities).toContainEqual(expect.objectContaining({ table: "notes" }));
    for (const [scenario, source] of [["abac", abac], ["rbac", rbac]] as const) {
      expect((await (await app.request("/model", scenario, "GET", undefined, sessionId)).json()).entities)
        .toContainEqual(expect.objectContaining({ table: "notes" }));
      expect(await (await app.request("/ability", scenario, "GET", undefined, sessionId)).json()).toMatchObject({ source, edited: true });
      expect(await (await app.request("/ability", scenario)).json()).toMatchObject({ source, edited: true });
    }
    expect((await (await app.request("/model")).json()).entities)
      .not.toContainEqual(expect.objectContaining({ table: "notes" }));
    const incompatible = {
      sql: sql.replace("status project_status NOT NULL", "state project_status NOT NULL"),
      seeds: {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(({ status, ...row }) => ({ ...row, state: status })),
      },
    };
    const validation = await app.request("/model/validate", "abac", "POST", incompatible, sessionId);
    expect(validation.status).toBe(200);
    expect(await validation.json()).not.toHaveProperty("sessionId");
    const reapplied = await app.request("/model", "abac", "PUT", incompatible, sessionId);
    expect(reapplied.status).toBe(200);
    const nextSession = (await reapplied.json()).sessionId;
    expect(nextSession).not.toBe(sessionId);
    await app.reload();
    expect(await (await app.request("/ability", "rbac", "GET", undefined, nextSession)).json()).toMatchObject({ source: rbac, edited: true });
    const model = await (await app.request("/model", "rbac", "GET", undefined, nextSession)).json();
    expect(model.entities.find((entity: { name: string }) => entity.name === "Project").columns)
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: "state" })]));
  }, 30000);
});

function setup() {
  const storage = persistentSessions();
  return {
    reload: () => storage.reload(),
    async [Symbol.asyncDispose]() { await storage.close(); },
    request(path: string, scenario: ScenarioId = "abac", method = "GET", data?: unknown, session = "shared", identity = "alice") {
      return createApi("/api", storage.sessions).fetch(new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": session,
          "x-playground-scenario": scenario,
          "x-playground-identity": identity,
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }), { trace: { sql: [], steps: [], authorization: [] } });
    },
  };
}
