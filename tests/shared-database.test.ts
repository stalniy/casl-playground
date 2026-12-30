import { describe, expect, it } from "vitest";
import { createApi } from "../src/api/createApi";
import { persistentSessions } from "./persistent-sessions";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import type { ScenarioId } from "../src/app/domain";
import { findScenario, scenarios } from "../src/app/scenarios";
import { compileAbilitySource } from "../src/api/app/compileAbilitySource";
import { getDefaultAbilitySource as defaultAbilitySource } from "../src/api/app/services/PolicyService";

const policy = (rules: string) => `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
export function defineAbility(user) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  ${rules}
  return build();
}`;

describe("Shared scenario database", () => {
  it("returns the effective Claims source and rules for each identity", async () => {
    await using app = setup();
    const scenario = findScenario("claims")!;

    for (const user of defaultSeeds.users) {
      const response = await app.request("/ability", "claims", "GET", undefined, "shared", user.id);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        source: scenario.abilitySource,
        isDefault: true,
        rules: compileAbilitySource(scenario.abilitySource)(user).rules.concat({
          inverted: true,
          action: "delete:user",
        }),
      });
    }
  });

  it("returns the effective rules with the acting user's delete restriction", async () => {
    await using app = setup();
    for (const scenario of scenarios.filter(scenario => scenario.id !== "claims")) {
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
          isDefault: true,
          rules: [
            ...compileAbilitySource(scenario.abilitySource)(user).rules,
            denyOwnUserDeletion(user.id),
          ],
        });
      }
    }
    const source = policy("can('read', 'Project', { tenantId: user.tenantId });");
    expect((await app.request("/ability", "abac", "PUT", { source })).status).toBe(200);
    for (const [identity, tenantId] of [["alice", "tenant-1"], ["noah", "tenant-2"]]) {
      const response = await app.request("/ability", "abac", "GET", undefined, "shared", identity);
      expect(await response.json()).toEqual({
        source,
        isDefault: false,
        rules: [
          { action: "read", subject: "Project", conditions: { tenantId } },
          denyOwnUserDeletion(identity),
        ],
      });
    }
    expect((await app.request("/ability", "abac", "PUT", { source: null })).status).toBe(204);
    const scenario = findScenario("abac")!;
    const user = defaultSeeds.users[0];
    expect(await (await app.request("/ability")).json()).toEqual({
      source: scenario.abilitySource,
      isDefault: true,
      rules: [
        ...compileAbilitySource(scenario.abilitySource)(user).rules,
        denyOwnUserDeletion(user.id),
      ],
    });
  });

  it("shares edits while isolating saved policies, cached abilities, identities, and sessions", async () => {
    await using app = setup();
    const allowed = policy("can('manage', 'all');");
    const restricted = policy("can('read', 'Project', { tenantId: user.tenantId });");
    expect((await app.request("/ability", "abac", "PUT", { source: allowed })).status).toBe(200);
    expect((await app.request("/ability", "rbac", "PUT", { source: restricted })).status).toBe(200);
    expect((await app.request("/ability", "abac", "PUT", { source: "invalid" })).status).toBe(400);
    expect(await (await app.request("/ability", "abac")).json()).toMatchObject({ source: allowed, isDefault: false });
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
    expect(await (await app.request("/ability", "abac")).json()).toMatchObject({ source: allowed, isDefault: false });
    expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: restricted, isDefault: false });
    expect((await app.request("/ability", "abac", "PUT", { source: null })).status).toBe(204);
    expect(await (await app.request("/ability", "abac")).json()).toMatchObject({
      source: defaultAbilitySource("abac"),
      isDefault: true,
    });
    expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: restricted, isDefault: false });
    expect((await projects("rbac")).find(row => row.id === "atlas")?.name).toBe("Shared edit");
    expect(await (await app.request("/ability", "rbac", "GET", undefined, "other")).json()).toMatchObject({
      source: defaultAbilitySource("rbac"),
      isDefault: true,
    });
    expect((await app.request("/reset", "abac", "POST")).status).toBe(404);
    expect((await app.request("/reset-all", "abac", "POST")).status).toBe(204);
    expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({
      source: defaultAbilitySource("rbac"),
      isDefault: true,
    });
    expect((await projects("abac")).find(row => row.id === "atlas")?.name).toBe("Atlas API");
  }, 30000);

  it("preserves every policy when replacing the shared schema, including policies needing edits", async () => {
    await using app = setup();
    const abac = policy("can('manage', 'all');");
    const rbac = policy("can('read', 'Project', { status: 'active' });");
    for (const [scenario, source] of [["abac", abac], ["rbac", rbac]] as const)
      expect((await app.request("/ability", scenario, "PUT", { source })).status).toBe(200);
    const sql = `${DEFAULT_SCHEMA_SQL}\nCREATE TABLE notes (code TEXT PRIMARY KEY, body TEXT);`;
    expect((await app.request("/entity-schema", "abac", "PUT", { sql, seeds: defaultSeeds })).status).toBe(200);
    for (const [scenario, source] of [["abac", abac], ["rbac", rbac]] as const) {
      expect((await (await app.request("/entity-schema", scenario)).json()).entities.some((entity: { table: string }) => entity.table === "notes")).toBe(true);
      expect(await (await app.request("/ability", scenario)).json()).toMatchObject({ source, isDefault: false });
    }
    const incompatible = {
      sql: sql.replace("status project_status NOT NULL", "state project_status NOT NULL"),
      seeds: {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(({ status, ...row }) => ({ ...row, state: status })),
      },
    };
    for (const [path, method] of [["/entity-schema/validate", "POST"], ["/entity-schema", "PUT"]]) {
      const response = await app.request(path, "abac", method, incompatible);
      expect(response.status).toBe(200);
    }
    await app.reload();
    expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: rbac, isDefault: false });
    const entitySchema = await (await app.request("/entity-schema", "rbac")).json();
    expect(entitySchema.entities.find((entity: { name: string }) => entity.name === "Project").columns)
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: "state" })]));
  }, 30000);
});

function denyOwnUserDeletion(id: string) {
  return { inverted: true, action: "delete", subject: "User", conditions: { id } };
}

function setup() {
  const storage = persistentSessions();
  return {
    reload: () => storage.reload(),
    async [Symbol.asyncDispose]() {
      await storage.close();
    },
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
