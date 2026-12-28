import { applyEntitySchemaToSession } from "../src/api/app/services/entitySchemaService";
import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { createApi } from "../src/api/createApi";
import { SessionService } from "../src/api/app/services/sessionService";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import * as compiler from "../src/api/app/compileAbilitySource";
import { defaultAbilitySource } from "../src/api/app/defaultAbilitySource";
import type { ExecutionTrace } from "../src/api/app/trace";

describe("Session cache", () => {
  it("caches compiled policy factories through commits and invalidates replacements", async () => {
    const sessions = new SessionService();
    const api = createApi("/api", sessions);
    const evaluate = vi.spyOn(compiler, "compileAbilitySource");
    const source = `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
    export function defineAbility(user) {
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
      await request("/ability", "PUT", { source: source + "\n" });
      evaluate.mockClear();
      await request("/entities/Project");
      expect(evaluate).not.toHaveBeenCalled();
      await request("/ability", "DELETE");
      expect(evaluate).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
      evaluate.mockClear();
      await request("/entities/Project");
      expect(evaluate).not.toHaveBeenCalled();
      await request("/ability", "PUT", { source });
      evaluate.mockClear();
      resultValue(await sessions.useResult("cache", services =>
        applyEntitySchemaToSession(services, DEFAULT_SCHEMA_SQL, defaultSeeds)));
      await request("/ability");
      expect(evaluate).toHaveBeenCalledExactlyOnceWith(source);
      evaluate.mockClear();
      await request("/reset-all", "POST");
      await request("/ability");
      expect(evaluate).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
    }
    finally {
      evaluate.mockRestore();
      await sessions.close();
    }
  }, 30000);
});
