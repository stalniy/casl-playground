import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Action, Identity, ResourceType, Scenario, ScenarioId } from "../src/app/domain";
import { inspectAbility } from "../src/auth/enforcement";
import { accessibleBy } from "../src/api/db/predicate";
import { createPostgresCandidate, postgresDefaultSql } from "../src/api/db/postgres-schema";
import { introspectPostgres } from "../src/api/db/postgres-model";
import type { DataModel } from "../src/api/db/model";
import { defaultSeeds } from "../src/api/services/seeds/default-data";
import { findScenario, scenarios } from "../src/scenarios";

describe("Authorization", () => {
  const projects = defaultSeeds.projects.map(project => ({
    ...project,
    memberships: defaultSeeds.project_memberships.filter(member => member.projectId === project.id),
  }));
  let db: PGlite;
  let model: DataModel;
  beforeAll(async () => {
    db = await createPostgresCandidate(postgresDefaultSql, defaultSeeds);
    model = await introspectPostgres(db);
  });
  afterAll(() => db.close());

  const expectedUpdates: Record<ScenarioId, string[][]> = {
    claims: [
      ["atlas", "studio", "beacon", "orbit-launch"],
      ["atlas", "studio", "beacon", "orbit-launch"],
      [],
      [],
    ],
    actions: [
      ["atlas", "studio", "beacon", "orbit-launch"],
      ["atlas", "studio", "beacon", "orbit-launch"],
      [],
      [],
    ],
    rbac: [
      ["atlas", "studio", "beacon", "orbit-launch"],
      ["atlas", "studio", "beacon", "orbit-launch"],
      [],
      ["atlas", "studio", "beacon", "orbit-launch"],
    ],
    abac: [["atlas", "studio", "beacon"], ["orbit-launch"], [], ["atlas", "studio", "beacon"]],
    rebac: [["atlas", "studio"], ["orbit-launch"], ["beacon"], ["atlas", "studio", "beacon"]],
  };
  const actions: Action[] = ["read", "create", "update", "delete", "manage"];
  const subjects: ResourceType[] = ["Project", "Workspace"];

  describe.each(scenarios.map(scenario => [scenario.id, scenario] as const))(
    "%s",
    (_id: ScenarioId, scenario: Scenario) => {
      it.each(defaultSeeds.users)("applies the expected grants to $name", (user: Identity) => {
        const index = defaultSeeds.users.indexOf(user);
        const ability = scenario.ability(user);
        const accessible = (action: Action, type: ResourceType) =>
          (type === "Project" ? projects : defaultSeeds.workspaces)
            .filter(record => inspectAbility(ability, scenario.id, action, type, record).allowed)
            .map(record => record.id);
        expect(accessible("update", "Project")).toEqual(expectedUpdates[scenario.id][index]);
        const restricted = scenario.id === "abac" || scenario.id === "rebac";
        expect(accessible("read", "Project")).toEqual(
          projects
            .filter(project => !restricted || project.tenantId === user.tenantId)
            .map(project => project.id),
        );
        const usesIdentity = scenario.id === "claims" || scenario.id === "actions";
        const workspaceAdmin = usesIdentity
          ? ["alice", "noah"].includes(user.id)
          : user.role === "workspaceAdmin";
        const workspaces = workspaceAdmin
          ? defaultSeeds.workspaces
              .filter(workspace => !restricted || workspace.tenantId === user.tenantId)
              .map(workspace => workspace.id)
          : [];
        for (const action of actions) {
          expect(accessible(action, "Workspace")).toEqual(workspaces);
        }
        const managedProjects
          = !usesIdentity && workspaceAdmin ? expectedUpdates[scenario.id][index] : [];
        for (const action of ["create", "delete", "manage"] as const) {
          expect(accessible(action, "Project")).toEqual(managedProjects);
        }
      });

      it("enforces membership grants in memory and PostgreSQL", async () => {
        const restricted = scenario.id === "abac" || scenario.id === "rebac";
        for (const [type, table] of [
          ["ProjectMembership", "project_memberships"],
          ["WorkspaceMembership", "workspace_memberships"],
        ] as const) {
          const records = defaultSeeds[table];
          for (const user of defaultSeeds.users) {
            const ability = scenario.ability(user);
            const admin = scenario.id === "claims" || scenario.id === "actions"
              ? ["alice", "noah"].includes(user.id)
              : user.role === "workspaceAdmin";
            for (const action of actions) {
              const expected = records.filter(record =>
                (action === "read" || (admin && (action !== "manage" || scenario.id !== "claims")))
                && (!restricted || record.tenantId === user.tenantId));
              expect(records.filter(record =>
                inspectAbility(ability, scenario.id, action, type, record).allowed))
                .toEqual(expected);
              const { sql, params } = accessibleBy(ability, scenario.id, action, type, model);
              const actual = (await db.query(`SELECT * FROM ${table} WHERE (${sql})`, params)).rows;
              expect(actual).toHaveLength(expected.length);
              expect(actual).toEqual(expect.arrayContaining(expected));
            }
          }
        }
      });

      it("matches actual PostgreSQL queries", async () => {
        for (const user of defaultSeeds.users) {
          const ability = scenario.ability(user);
          for (const action of actions) {
            for (const type of subjects) {
              const records = type === "Project" ? projects : defaultSeeds.workspaces;
              const expected = records
                .filter(
                  record => inspectAbility(ability, scenario.id, action, type, record).allowed,
                )
                .map(row => row.id);
              const { sql, params } = accessibleBy(ability, scenario.id, action, type, model);
              const actual = (await db.query<{ id: string }>(
                `SELECT id FROM ${model.entities.find(entity => entity.name === type)!.table} WHERE (${sql}) ORDER BY id`,
                params,
              )).rows;
              expect(
                actual.map(row => row.id),
                `${user.id} ${action} ${type}`,
              ).toEqual(expected.sort());
            }
          }
        }
      });
    },
  );

  it("preserves ordered allow and deny rules, including a higher-priority exception", async () => {
    const { can, cannot, build } = new AbilityBuilder(createMongoAbility);
    can("read", "Project");
    cannot("read", "Project", { tenantId: "tenant-1" });
    can("read", "Project", { id: "atlas" });
    const ability = build();
    const [atlas, studio] = projects;
    expect(inspectAbility(ability, "abac", "read", "Project", atlas).allowed).toBe(true);
    expect(inspectAbility(ability, "abac", "read", "Project", studio)).toMatchObject({
      allowed: false,
      matchingRule: { inverted: true },
    });
    const { sql, params } = accessibleBy(ability, "abac", "read", "Project", model);
    expect(
      (await db.query<{ id: string }>(`SELECT id FROM projects WHERE ${sql} ORDER BY id`, params))
        .rows.map(row => row.id),
    ).toEqual(["atlas", "orbit-launch"]);
    cannot("read", "Project");
    can("read", "Project", { id: "studio" });
    const exception = accessibleBy(build(), "abac", "read", "Project", model);
    expect(
      (await db.query(
        `SELECT id FROM projects WHERE ${exception.sql}`,
        exception.params,
      )).rows,
    ).toEqual([{ id: "studio" }]);
  });

  describe("ReBAC policy examples", () => {
    let scenario: NonNullable<ReturnType<typeof findScenario>>;
    beforeAll(() => {
      scenario = findScenario("rebac")!;
    });
    it("uses tenant and project administrator membership", () => {
      const alice = defaultSeeds.users[0];
      const ability = scenario.ability(alice);
      const allowed = projects.filter(
        project => inspectAbility(ability, "rebac", "update", "Project", project).allowed,
      );
      expect(allowed.map(project => project.id)).toEqual(["atlas", "studio"]);
      const { sql, params } = accessibleBy(ability, "rebac", "update", "Project", model);
      expect(sql).toContain("EXISTS");
      expect(params).toEqual(["tenant-1", "alice", "projectAdmin"]);
    });
  });
});
