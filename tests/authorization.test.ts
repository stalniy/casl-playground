import { resultValue } from "./result-value";
import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Action, Identity, ResourceType, Scenario, ScenarioId } from "../src/app/domain";
import { inspectAbility } from "../src/auth/enforcement";
import { accessibleBy } from "../src/api/infrastructure/db/accessibleBy";
import { createPostgresDb, postgresDefaultSql } from "../src/api/infrastructure/db/postgres-schema";
import { findEntitySchema } from "../src/api/infrastructure/repositories/entity-schema-repository";
import { createDbAdapter } from "../src/api/infrastructure/db/createDbAdapter";
import { entityRepository } from "../src/api/infrastructure/repositories/entity-repository";
import { entitiesService } from "../src/api/application/entitiesService";
import { traceAuthorization } from "../src/api/application/authorization";
import type { ExecutionTrace } from "../src/api/application/trace";
import type { EntitySchema } from "../src/api/domain/entity-schema";
import { defaultSeeds } from "../src/api/infrastructure/seeds/default-data";
import { findScenario, scenarios } from "../src/scenarios";

describe("Authorization", () => {
  const projects = defaultSeeds.projects.map(project => ({
    ...project,
    members: defaultSeeds.project_memberships.filter(member => member.projectId === project.id),
  }));
  let db: PGlite;
  let model: EntitySchema;
  beforeAll(async () => {
    db = resultValue(await createPostgresDb(postgresDefaultSql, defaultSeeds));
    model = resultValue(await findEntitySchema(db));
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

      it("enforces project membership access through aggregate roots", async () => {
        for (const user of defaultSeeds.users) {
          const ability = scenario.ability(user);
          const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
          const service = entitiesService(
            entityRepository(createDbAdapter(db, trace), model),
            model,
            ability,
            traceAuthorization(scenario.id, trace, model),
          );
          const allowed = (action: Action, project: typeof projects[number]) =>
            inspectAbility(ability, scenario.id, action, "Project", project).allowed;
          const expected = projects.filter(project => allowed("read", project));
          const actual = resultValue(await service.list("Project"));
          expect(actual).toHaveLength(expected.length);
          expect(actual).toEqual(expect.arrayContaining(expected.map(project =>
            expect.objectContaining({
              id: project.id,
              members: project.members,
              $permissions: {
                read: { allowed: true, defaultFieldAllowed: true, fields: {} },
                update: {
                  allowed: allowed("update", project),
                  defaultFieldAllowed: allowed("update", project),
                  fields: {},
                },
                delete: allowed("delete", project),
              },
            }))));
          await expect(service.list("ProjectMembership")).resolves.toMatchObject({ ok: false, error: { kind: "invalid" } });
          expect(trace.authorization).toHaveLength(4);
          expect(trace.authorization.every(check => check.subject === "Project")).toBe(true);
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
                `SELECT id FROM ${model.getEntityTypes().find(entity => entity.name === type)!.table} WHERE (${sql}) ORDER BY id`,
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
