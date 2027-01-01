import { describe, expect, expectTypeOf, it, vi } from "vitest";
import type { ExecutionTrace } from "../src/api/app/trace.ts";
import { failure, success } from "../src/api/domain/result.ts";
import { createDbAdapter } from "../src/api/infra/db/createDbAdapter.ts";
import * as usersModule from "../src/api/infra/repositories/UserRepository.ts";
import { openTestDatabase } from "./postgres-db.ts";

describe(createDbAdapter.name, () => {
  it("uses fixed repository keys and caches each repository on its adapter", async () => {
    using constructUserRepository = vi.spyOn(usersModule, "UserRepository");
    await using db = await openTestDatabase();
    expect(constructUserRepository).not.toHaveBeenCalled();
    const users = db.getRepository("User");

    expectTypeOf(users).toEqualTypeOf<usersModule.UserRepository>();
    expectTypeOf<Parameters<typeof db.getRepository>[0]>()
      .toEqualTypeOf<"Entity" | "EntitySchema" | "Policy" | "User">();
    expect(db.getRepository("User")).toBe(users);
    expect(constructUserRepository).toHaveBeenCalledExactlyOnceWith(db);
  });

  it("binds repositories to the transaction and trace of their adapter", async () => {
    await using db = await openTestDatabase();
    await db.exec(`
      CREATE SCHEMA "casl-playground";
      CREATE TABLE "casl-playground".playground_policy (scenario_id text PRIMARY KEY, source text);
    `);
    const policies = db.getRepository("Policy");
    await policies.initializeRows(["abac"]);
    const trace: ExecutionTrace = { authorization: [], sql: [], steps: [] };

    const result = await db.transaction(async (tx) => {
      const txPolicies = tx.getRepository("Policy");
      const traced = tx.withTrace(trace);
      const tracedPolicies = traced.getRepository("Policy");
      expect(txPolicies).not.toBe(policies);
      expect(tracedPolicies).not.toBe(txPolicies);

      await txPolicies.save("abac", "uncommitted source");
      await traced.transaction(async (nested) => {
        expect(nested.getRepository("Policy")).toBe(tracedPolicies);
        expect(await tracedPolicies.findSource("abac")).toBe("uncommitted source");
        return success(undefined);
      });
      return failure({ code: "discard_changes", message: "Discard changes" });
    });

    expect(result.ok).toBe(false);
    expect(await policies.findSource("abac")).toBeNull();
    expect(trace.sql).toEqual([{
      sql: `SELECT source FROM "casl-playground".playground_policy WHERE scenario_id = $1 FOR SHARE`,
      params: ["abac"],
    }]);
  });

  it("binds temporary repositories to an independent database", async () => {
    await using db = await openTestDatabase();
    const policies = db.getRepository("Policy");

    const result = await db.withTemporary(async (temporary) => {
      await temporary.exec(`
        CREATE SCHEMA "casl-playground";
        CREATE TABLE "casl-playground".playground_policy (scenario_id text PRIMARY KEY, source text);
      `);
      const temporaryPolicies = temporary.getRepository("Policy");
      await temporaryPolicies.initializeRows(["abac"]);
      expect(temporaryPolicies).not.toBe(policies);
      expect(temporary.getRepository("Policy")).toBe(temporaryPolicies);
      await temporaryPolicies.save("abac", "temporary source");
      return success(await temporaryPolicies.findSource("abac"));
    });

    expect(result).toEqual(success("temporary source"));
    expect((await db.query(`SELECT to_regclass('"casl-playground".playground_policy') AS table`)).rows)
      .toEqual([{ table: null }]);
  });
});
