import { resultValue } from "./result-value";
import { describe, expect, it, vi } from "vitest";
import { createApi } from "../src/api/createApi";
import { SessionService } from "../src/api/app/services/SessionService";
import { PolicyService } from "../src/api/app/services/PolicyService";
import { PolicyRepository } from "../src/api/infra/repositories/PolicyRepository";
import { openTemporaryDatabase } from "../src/api/infra/db/createDbAdapter";
import { failure } from "../src/api/domain/result";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import * as compiler from "../src/api/app/compileAbilitySource";
import { defaultAbilitySource } from "../src/api/app/defaultAbilitySource";
import type { ExecutionTrace } from "../src/api/app/trace";

const source = `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
export function defineAbility(user) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  can('manage', 'all');
  can('read', 'Project', { name: user.name });
  return build();
}`;

describe("Session policy caching", () => {
  it("reuses factories across identities, replacements, deletions and schema changes", async () => {
    await using fixture = setup();
    const { sessions, request, compile } = fixture;
    const alice = await request("/ability");
    const noah = await request("/ability", { identity: "noah" });
    expect(await alice.response.json()).toMatchObject({ rules: expect.arrayContaining([
      { action: "read", subject: "Project", conditions: { tenantId: "tenant-1" } },
    ]) });
    expect(await noah.response.json()).toMatchObject({ rules: expect.arrayContaining([
      { action: "read", subject: "Project", conditions: { tenantId: "tenant-2" } },
    ]) });
    expect(compile).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
    compile.mockClear();

    await request("/ability", { method: "PUT", data: { source } });
    expect(compile).toHaveBeenCalledExactlyOnceWith(source);
    compile.mockClear();
    const updated = await request("/ability");
    expect(await updated.response.json()).toMatchObject({ source, edited: true });
    expect(JSON.stringify(updated.trace.sql)).toContain("playground_policy");
    const warm = await request("/entities/Project", { identity: "noah" });
    expect(JSON.stringify(warm.trace.sql)).not.toContain("playground_policy");

    await request("/entities/User", { method: "PUT", data: {
      action: "update",
      key: { id: "alice" },
      data: { name: "Changed" },
    } });
    const changed = await request("/ability");
    expect(await changed.response.json()).toMatchObject({ rules: expect.arrayContaining([
      { action: "read", subject: "Project", conditions: { name: "Changed" } },
    ]) });
    expect(compile).not.toHaveBeenCalled();

    const replacement = source + "\n";
    await request("/ability", { method: "PUT", data: { source: replacement } });
    expect(compile).toHaveBeenCalledExactlyOnceWith(replacement);
    compile.mockClear();
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: replacement,
      edited: true,
    });

    await request("/ability", { method: "DELETE" });
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: defaultAbilitySource("abac"),
      edited: false,
    });
    await request("/ability", { method: "PUT", data: { source } });
    expect(await (await request("/ability")).response.json()).toMatchObject({ source, edited: true });
    resultValue(await sessions.useResult("cache", ({ entitySchemaService }) =>
      entitySchemaService.applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds)));
    expect(await (await request("/ability")).response.json()).toMatchObject({ source, edited: true });
    await request("/reset-all", { method: "POST" });
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: defaultAbilitySource("abac"),
      edited: false,
    });
    expect(compile).not.toHaveBeenCalled();
  }, 30000);

  it("resolves rolled back sources and retains their compiled factories", async () => {
    await using fixture = setup();
    const { sessions, request, compile } = fixture;
    await request("/ability", { method: "PUT", data: { source } });
    await request("/ability");
    compile.mockClear();
    const replacement = source + "\n";

    const rolledBack = await sessions.useResult("cache", async ({ db, store }) => {
      const policy = new PolicyService(new PolicyRepository(db), store);
      resultValue(await policy.save("abac", replacement));
      expect((await policy.load("abac")).source).toBe(replacement);
      return failure("invalid", "Roll back policy update");
    });
    expect(rolledBack.ok).toBe(false);
    expect(await (await request("/ability")).response.json()).toMatchObject({ source, edited: true });
    expect(compile).toHaveBeenCalledExactlyOnceWith(replacement);
    compile.mockClear();

    await request("/ability", { method: "PUT", data: { source: replacement } });
    await request("/ability");
    expect(compile).not.toHaveBeenCalled();

    await expect(sessions.use("cache", async ({ db, store }) => {
      const policy = new PolicyService(new PolicyRepository(db), store);
      await policy.clear("abac");
      expect((await policy.load("abac")).edited).toBe(false);
      throw new Error("Roll back policy deletion");
    })).rejects.toThrow("Roll back policy deletion");
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: replacement,
      edited: true,
    });
    expect(compile).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
    compile.mockClear();
    await request("/ability", { method: "DELETE" });
    expect(await (await request("/ability")).response.json()).toMatchObject({
      source: defaultAbilitySource("abac"),
      edited: false,
    });
    expect(compile).not.toHaveBeenCalled();
  });

  it("creates independent stores for each session and discards them on close", async () => {
    await using fixture = setup();
    const { sessions, request, compile } = fixture;
    await request("/ability");
    await request("/ability", { session: "other" });
    expect(compile.mock.calls).toEqual([
      [defaultAbilitySource("abac")],
      [defaultAbilitySource("abac")],
    ]);
    compile.mockClear();
    await sessions.close();
    await request("/ability");
    expect(compile).toHaveBeenCalledExactlyOnceWith(defaultAbilitySource("abac"));
  });
});

function setup() {
  const sessions = new SessionService(openTemporaryDatabase);
  const api = createApi("/api", sessions);
  const compile = vi.spyOn(compiler, "compileAbilitySource");

  async function request(path: string, options: {
    method?: string;
    data?: unknown;
    identity?: string;
    session?: string;
  } = {}) {
    const { method = "GET", data, identity = "alice", session = "cache" } = options;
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
    return { response, trace };
  }

  return {
    sessions,
    request,
    compile,
    async [Symbol.asyncDispose]() {
      compile.mockRestore();
      await sessions.close();
    },
  };
}
