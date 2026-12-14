import { describe, expect, it } from "vitest";
import { createApi } from "../src/api/routes";
import { PostgresSessions } from "../src/api/db/postgres-sessions";
import { postgresDefaultSql } from "../src/api/db/postgres-schema";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
import type { ScenarioId } from "../src/app/domain";
import { scenarios } from "../src/scenarios";

function playground() {
  const values = new Map<string, Uint8Array>();
  const revisions = new Map<string, string>();
  const snapshots = {
    read: async (key: string) => values.get(key),
    revision: async (key: string) => revisions.get(key),
    write: async (key: string, value: Uint8Array) => {
      values.set(key, value);
      const revision = crypto.randomUUID();
      revisions.set(key, revision);
      return revision;
    },
    clear: async (prefix: string) => {
      for (const key of values.keys()) {
        if (key.startsWith(prefix)) {
          values.delete(key);
          revisions.delete(key);
        }
      }
    },
  };
  let sessions = new PostgresSessions(snapshots);
  return {
    values,
    reload() { sessions = new PostgresSessions(snapshots); },
    close: () => sessions.resetAll("shared"),
    request(path: string, scenario: ScenarioId = "abac", method = "GET", data?: unknown, session = "shared", identity = "alice") {
      return createApi("/api", sessions).fetch(new Request(`http://localhost/api${path}`, {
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

const policy = (rules: string) => `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
export function rulesFor(user) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  ${rules}
  return build();
}`;

describe("Shared scenario database", () => {
  it("returns evaluated rules for the selected scenario and identity", async () => {
    const app = playground();
    try {
      for (const scenario of scenarios) {
        for (const user of scenario.seed.identities) {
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
            source: null,
            rules: scenario.ability(user).rules,
          });
        }
      }
      const source = policy("can('read', 'Project', { tenantId: user.tenantId });");
      expect((await app.request("/ability", "abac", "PUT", { source })).status).toBe(200);
      for (const [identity, tenantId] of [["alice", "tenant-1"], ["noah", "tenant-2"]]) {
        const response = await app.request("/ability", "abac", "GET", undefined, "shared", identity);
        expect(await response.json()).toEqual({
          source,
          rules: [{ action: "read", subject: "Project", conditions: { tenantId } }],
        });
      }
      expect((await app.request("/ability", "abac", "DELETE")).status).toBe(204);
      const scenario = scenarios.find(scenario => scenario.id === "abac")!;
      expect(await (await app.request("/ability")).json()).toEqual({
        source: null,
        rules: scenario.ability(scenario.seed.identities[0]).rules,
      });
    }
    finally {
      await app.close();
    }
  });

  it("shares edits while isolating saved policies, cached abilities, identities, and sessions", async () => {
    const app = playground();
    try {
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
      const key = encodeURIComponent(JSON.stringify({ id: "atlas" }));
      expect((await app.request(`/entities/Project/${key}`, "abac", "PATCH", { name: "Shared edit" })).status).toBe(200);
      expect((await projects("rbac")).find(row => row.id === "atlas")?.name).toBe("Shared edit");
      expect([...app.values.keys()]).toEqual(["shared/postgres-v2"]);
      app.reload();
      expect((await projects("rbac")).find(row => row.id === "atlas")?.name).toBe("Shared edit");
      expect(await (await app.request("/ability", "abac")).json()).toMatchObject({ source: allowed });
      expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: restricted });
      expect((await app.request("/ability", "abac", "DELETE")).status).toBe(204);
      expect(await (await app.request("/ability", "abac")).json()).toMatchObject({ source: null });
      expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: restricted });
      expect((await projects("rbac")).find(row => row.id === "atlas")?.name).toBe("Shared edit");
      expect(await (await app.request("/ability", "rbac", "GET", undefined, "other")).json()).toMatchObject({ source: null });
      expect((await app.request("/reset", "abac", "POST")).status).toBe(404);
      expect((await app.request("/reset-all", "abac", "POST")).status).toBe(204);
      expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: null });
      expect((await projects("abac")).find(row => row.id === "atlas")?.name).toBe("Atlas API");
    }
    finally {
      await app.close();
    }
  }, 30000);

  it("preserves every policy when replacing the shared schema, including policies needing edits", async () => {
    const app = playground();
    try {
      const abac = policy("can('manage', 'all');");
      const rbac = policy("can('read', 'Project', { status: 'active' });");
      for (const [scenario, source] of [["abac", abac], ["rbac", rbac]] as const)
        expect((await app.request("/ability", scenario, "PUT", { source })).status).toBe(200);
      const sql = `${postgresDefaultSql}\nCREATE TABLE notes (code TEXT PRIMARY KEY, body TEXT);`;
      expect((await app.request("/model", "abac", "PUT", { sql, seeds: defaultSeeds })).status).toBe(200);
      for (const scenario of ["abac", "rbac"] as const) {
        expect((await (await app.request("/model", scenario)).json()).entities.some((entity: { table: string }) => entity.table === "notes")).toBe(true);
        expect(await (await app.request("/ability", scenario)).json()).toMatchObject({ source: scenario === "abac" ? abac : rbac });
      }
      const incompatible = {
        sql: sql.replace("status project_status NOT NULL", "state project_status NOT NULL"),
        seeds: {
          ...defaultSeeds,
          projects: defaultSeeds.projects.map(({ status, ...row }) => ({ ...row, state: status })),
        },
      };
      for (const [path, method] of [["/model/validate", "POST"], ["/model", "PUT"]]) {
        const response = await app.request(path, "abac", method, incompatible);
        expect(response.status).toBe(200);
      }
      app.reload();
      expect(await (await app.request("/ability", "rbac")).json()).toMatchObject({ source: rbac });
      const model = await (await app.request("/model", "rbac")).json();
      expect(model.entities.find((entity: { name: string }) => entity.name === "Project").columns)
        .toEqual(expect.arrayContaining([expect.objectContaining({ name: "state" })]));
    }
    finally {
      await app.close();
    }
  }, 30000);
});
