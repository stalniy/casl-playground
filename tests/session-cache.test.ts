import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { createApi } from "../src/api/createApi";
import { PostgresSessions } from "../src/api/infrastructure/db/postgres-sessions";
import * as schema from "../src/api/infrastructure/repositories/entity-schema-repository";
import { postgresDefaultSql } from "../src/api/infrastructure/db/postgres-schema";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import * as compiler from "../src/api/application/compileAbilitySource";
import { defaultAbilitySource } from "../src/api/application/defaultAbilitySource";
import type { ExecutionTrace } from "../src/api/application/trace";

describe("Session cache", () => {
  it("caches schema and compiled policy factories within each session", async () => {
    const sessions = new PostgresSessions();
    const api = createApi("/api", sessions);
    const evaluate = vi.spyOn(compiler, "compileAbilitySource");
    const introspect = vi.spyOn(schema, "findEntitySchema");
    const source = `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
    export function defineAbility(user) {
      const { can, build } = new AbilityBuilder(createMongoAbility);
      can('manage', 'all');
      return build();
    }`;
    let session = "cache";
    async function request(path: string, method = "GET", data?: unknown, identity = "alice") {
      const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
      const response = await api.fetch(new Request(`http://localhost/api${path}`, {
        method,
        headers: {
          "x-playground-session": session,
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
      await request("/ability");
      await request("/ability", "GET", undefined, "noah");
      expect(evaluate).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
      evaluate.mockClear();
      await request("/ability", "PUT", { source });
      expect(evaluate).toHaveBeenCalledExactlyOnceWith(source);
      evaluate.mockClear();
      await request("/entities/Project");
      await request("/entities/Project", "GET", undefined, "noah");
      expect(evaluate).not.toHaveBeenCalled();
      const warm = await request("/entities/Project");
      expect(JSON.stringify(warm.sql)).not.toContain("playground_policy");
      expect(introspect).toHaveBeenCalledTimes(1);
      expect(evaluate).not.toHaveBeenCalled();
      await request("/entities/User", "PUT", {
        action: "update",
        key: { id: "alice" },
        data: { name: "Changed" },
      });
      await request("/entities/Project", "GET", undefined, "noah");
      expect(evaluate).not.toHaveBeenCalled();
      await request("/entities/Project");
      expect(evaluate).not.toHaveBeenCalled();
      expect(introspect).toHaveBeenCalledTimes(1);
      await request("/ability", "PUT", { source: source + "\n" });
      evaluate.mockClear();
      await request("/entities/Project");
      expect(evaluate).not.toHaveBeenCalled();
      await request("/ability", "DELETE");
      expect(evaluate).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
      evaluate.mockClear();
      await request("/entities/Project");
      expect(evaluate).not.toHaveBeenCalled();
      const applied = resultValue(await sessions.apply(session, postgresDefaultSql, defaultSeeds));
      introspect.mockClear();
      await request("/model");
      expect(introspect).not.toHaveBeenCalled();
      session = applied.sessionId;
      await request("/model");
      await request("/model");
      expect(introspect).not.toHaveBeenCalled();
      const reset = await sessions.resetAll();
      session = reset.sessionId;
      await request("/model");
      await request("/model");
      expect(introspect).toHaveBeenCalledTimes(1);
      session = applied.sessionId;
      await request("/model");
      expect(introspect).toHaveBeenCalledTimes(1);
    }
    finally {
      evaluate.mockRestore();
      introspect.mockRestore();
      await sessions.close();
    }
  }, 30000);
});
