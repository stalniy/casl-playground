import { describe, expect, it, vi } from "vitest";
import { createApi } from "../src/api/routes";
import { PostgresSessions } from "../src/api/db/postgres-sessions";
import * as schema from "../src/api/db/postgres-model";
import { postgresDefaultSql } from "../src/api/db/postgres-schema";
import { defaultSeeds } from "../src/api/db/default-data";
import * as compiler from "../src/auth/edited-ability";
import { findScenario } from "../src/scenarios";
import type { ExecutionTrace } from "../src/api/trace";

describe("Session cache", () => {
  it("caches schema, saved policy and identity abilities through commits and invalidates replacements", async () => {
    const snapshots = new Map<string, Uint8Array>();
    const revisions = new Map<string, string>();
    const storage = {
      read: async (key: string) => snapshots.get(key),
      revision: async (key: string) => revisions.get(key),
      write: async (key: string, value: Uint8Array) => {
        snapshots.set(key, value);
        const revision = crypto.randomUUID();
        revisions.set(key, revision);
        return revision;
      },
      clear: async () => {
        snapshots.clear();
        revisions.clear();
      },
    };
    const sessions = new PostgresSessions(storage);
    const api = createApi("/api", sessions);
    const evaluate = vi.spyOn(compiler, "compileEditedAbility");
    const introspect = vi.spyOn(schema, "introspectPostgres");
    const source = `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
    export function rulesFor(user) {
      const { can, build } = new AbilityBuilder(createMongoAbility);
      can('manage', 'all');
      return build();
    }`;
    async function request(path: string, method = "GET", data?: unknown, identity = "alice") {
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const response = await api.fetch(new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": "cache",
          "x-playground-scenario": "abac",
          "x-playground-identity": identity,
          "content-type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }), { trace });
      expect(response.status, await response.clone().text()).toBeLessThan(400);
      return trace;
    }
    try {
      await request("/ability", "PUT", { source });
      evaluate.mockClear();
      await request("/entities/Project");
      await request("/entities/Project", "GET", undefined, "noah");
      expect(evaluate).toHaveBeenCalledTimes(2);
      const warm = await request("/entities/Project");
      expect(JSON.stringify(warm.sql)).not.toContain("playground_policy");
      expect(introspect).toHaveBeenCalledTimes(1);
      expect(evaluate).toHaveBeenCalledTimes(2);
      const key = encodeURIComponent(JSON.stringify({ id: "alice" }));
      await request(`/entities/User/${key}`, "PATCH", { name: "Changed" });
      await request("/entities/Project", "GET", undefined, "noah");
      expect(evaluate).toHaveBeenCalledTimes(2);
      await request("/entities/Project");
      expect(evaluate).toHaveBeenCalledTimes(3);
      expect(introspect).toHaveBeenCalledTimes(1);
      await request("/ability", "PUT", { source: source + "\n" });
      evaluate.mockClear();
      await request("/entities/Project");
      expect(evaluate).toHaveBeenCalledTimes(1);
      await request("/ability", "DELETE");
      evaluate.mockClear();
      await request("/entities/Project");
      expect(evaluate).not.toHaveBeenCalled();
      const scenario = findScenario("abac")!;
      await sessions.apply("cache", scenario, postgresDefaultSql, defaultSeeds);
      introspect.mockClear();
      await request("/model");
      await request("/model");
      expect(introspect).toHaveBeenCalledTimes(1);
      await sessions.reset("cache", scenario);
      await request("/model");
      expect(introspect).toHaveBeenCalledTimes(2);
      const other = new PostgresSessions(storage);
      await other.reset("cache", scenario);
      await request("/model");
      expect(introspect).toHaveBeenCalledTimes(3);
      await sessions.resetAll("cache");
      await request("/model");
      expect(introspect).toHaveBeenCalledTimes(4);
    }
    finally {
      evaluate.mockRestore();
      introspect.mockRestore();
      await sessions.resetAll("cache");
    }
  }, 30000);
});
