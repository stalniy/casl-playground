import { resultValue } from "./result-value";
import { AbilityBuilder, createMongoAbility } from "@casl/ability";
import { describe, expect, it } from "vitest";
import type { Action, ResourceType, Scenario, ScenarioId } from "../src/app/domain";
import { inspectAbility } from "../src/app/inspectAbility";
import { accessibleBy } from "../src/api/infra/db/accessibleBy";
import { createEntitySchemaService, createPostgresDb } from "./postgres-db";
import { DEFAULT_SCHEMA_SQL } from "../src/api/infra/seeds/defaultEntitySchema";
import { EntityService } from "../src/api/app/services/EntityService";
import { EntityAuthorizationService } from "../src/api/app/services/EntityAuthorizationService";
import type { ExecutionTrace } from "../src/api/app/trace";
import { defaultSeeds } from "../src/api/infra/seeds/defaultSeeds";
import { compileAbilitySource } from "../src/api/app/compileAbilitySource";
import { findScenario, scenarios } from "../src/app/scenarios";

describe("Authorization", () => {
  const projects = defaultSeeds.projects.map(project => ({
    ...project,
    members: defaultSeeds.project_memberships.filter(member => member.projectId === project.id),
  }));
  const allProjects = ["atlas", "studio", "beacon", "orbit-launch"];
  const tenantOneProjects = ["atlas", "studio", "beacon"];
  const tenantTwoProjects = ["orbit-launch"];
  const allWorkspaces = ["platform", "design", "orbit"];
  const expectedGrants: Record<ScenarioId, {
    identity: string;
    read: string[];
    update: string[];
    manage: string[];
    workspaces: string[];
  }[]> = {
    claims: [
      { identity: "alice", read: allProjects, update: allProjects, manage: [], workspaces: allWorkspaces },
      { identity: "noah", read: allProjects, update: allProjects, manage: [], workspaces: allWorkspaces },
      { identity: "maya", read: allProjects, update: [], manage: [], workspaces: [] },
      { identity: "eli", read: allProjects, update: [], manage: [], workspaces: [] },
    ],
    actions: [
      { identity: "alice", read: allProjects, update: allProjects, manage: [], workspaces: allWorkspaces },
      { identity: "noah", read: allProjects, update: allProjects, manage: [], workspaces: allWorkspaces },
      { identity: "maya", read: allProjects, update: [], manage: [], workspaces: [] },
      { identity: "eli", read: allProjects, update: [], manage: [], workspaces: [] },
    ],
    rbac: [
      { identity: "alice", read: allProjects, update: allProjects, manage: [], workspaces: [] },
      { identity: "noah", read: allProjects, update: allProjects, manage: [], workspaces: [] },
      { identity: "maya", read: allProjects, update: [], manage: [], workspaces: [] },
      { identity: "eli", read: allProjects, update: allProjects, manage: allProjects, workspaces: allWorkspaces },
    ],
    abac: [
      { identity: "alice", read: tenantOneProjects, update: tenantOneProjects, manage: [], workspaces: [] },
      { identity: "noah", read: tenantTwoProjects, update: tenantTwoProjects, manage: [], workspaces: [] },
      { identity: "maya", read: tenantOneProjects, update: [], manage: [], workspaces: [] },
      { identity: "eli", read: tenantOneProjects, update: tenantOneProjects, manage: tenantOneProjects, workspaces: ["platform", "design"] },
    ],
    rebac: [
      { identity: "alice", read: tenantOneProjects, update: ["atlas", "studio"], manage: [], workspaces: [] },
      { identity: "noah", read: tenantTwoProjects, update: tenantTwoProjects, manage: [], workspaces: [] },
      { identity: "maya", read: tenantOneProjects, update: ["beacon"], manage: [], workspaces: [] },
      { identity: "eli", read: tenantOneProjects, update: tenantOneProjects, manage: tenantOneProjects, workspaces: ["platform", "design"] },
    ],
  };
  const actions: Action[] = ["read", "create", "update", "delete", "manage"];

  describe.each(scenarios.map(scenario => [scenario.id, scenario] as const))(
    "when using the %s policy",
    (_id: ScenarioId, scenario: Scenario) => {
      it.each(expectedGrants[scenario.id])("applies the expected grants to $identity", (grants) => {
        const user = defaultSeeds.users.find(user => user.id === grants.identity)!;
        const ability = compileAbilitySource(scenario.abilitySource)(user);
        const accessible = (action: Action, type: ResourceType, records: { id: string }[]) =>
          records
            .filter(record => inspectAbility(ability, scenario.id, action, type, record).allowed)
            .map(record => record.id);
        expect(accessible("update", "Project", projects)).toEqual(grants.update);
        expect(accessible("read", "Project", projects)).toEqual(grants.read);
        for (const action of actions) {
          expect(accessible(action, "Workspace", defaultSeeds.workspaces)).toEqual(grants.workspaces);
        }
        for (const action of ["create", "delete", "manage"] as const) {
          expect(accessible(action, "Project", projects)).toEqual(grants.manage);
        }
      });

      it("enforces project membership access through aggregate roots", async () => {
        await using fixture = await setup();
        const { db, entitySchemaService } = fixture;
        for (const grants of expectedGrants[scenario.id]) {
          const user = defaultSeeds.users.find(user => user.id === grants.identity)!;
          const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
          const adapter = db.withTrace(trace);
          const service = new EntityService(adapter.getRepository("Entity"), entitySchemaService);
          const authz = new EntityAuthorizationService(
            user,
            scenario.id,
            trace,
            compileAbilitySource(scenario.abilitySource),
          );
          const expected = projects.filter(project => grants.read.includes(project.id));
          const actual = resultValue(await service.list("Project", authz)).map(({ props }) => props);
          expect(actual).toHaveLength(expected.length);
          expect(actual).toEqual(expect.arrayContaining(expected.map(project =>
            expect.objectContaining({
              id: project.id,
              members: project.members,
              $permissions: {
                read: { allowed: true, defaultFieldAllowed: true, fields: {} },
                update: {
                  allowed: grants.update.includes(project.id),
                  defaultFieldAllowed: grants.update.includes(project.id),
                  fields: {},
                },
                delete: grants.manage.includes(project.id),
              },
            }))));
          await expect(service.list("ProjectMembership", authz)).resolves.toMatchObject({ ok: false, error: { kind: "invalid" } });
          expect(trace.authorization).toHaveLength(6);
          expect(trace.authorization.every(check => check.subject === "Project")).toBe(true);
        }
      });

      it("applies the expected grants in PostgreSQL queries", async () => {
        await using fixture = await setup();
        const { db, entitySchema } = fixture;
        for (const grants of expectedGrants[scenario.id]) {
          const user = defaultSeeds.users.find(user => user.id === grants.identity)!;
          const ability = compileAbilitySource(scenario.abilitySource)(user);
          const checks: [Action, ResourceType, string[]][] = [
            ["read", "Project", grants.read],
            ["update", "Project", grants.update],
            ["create", "Project", grants.manage],
            ["delete", "Project", grants.manage],
            ["manage", "Project", grants.manage],
            ...actions.map((action): [Action, ResourceType, string[]] => [action, "Workspace", grants.workspaces]),
          ];
          for (const [action, type, expected] of checks) {
            const entityType = entitySchema.getEntityTypeOrThrow(type);
            const { sql, params } = accessibleBy(ability, scenario.id, action, entityType);
            const actual = (await db.query<{ id: string }>(
              `SELECT id FROM ${entityType.metadata.table} WHERE (${sql}) ORDER BY id`,
              params,
            )).rows;
            expect(actual.map(row => row.id), `${user.id} ${action} ${type}`).toEqual([...expected].sort());
          }
        }
      });
    },
  );

  it("uses each actor's scenario on the same entity service", async () => {
    await using fixture = await setup();
    const { db, entitySchemaService } = fixture;
    const trace: ExecutionTrace = { sql: [], steps: [], authorization: [] };
    const service = new EntityService(db.withTrace(trace).getRepository("Entity"), entitySchemaService);
    const identity = defaultSeeds.users[0];
    const createAbility = () => createMongoAbility([
      { action: "read", subject: "Project", conditions: { id: "atlas" } },
      { action: "read:project", subject: "all" },
    ]);
    const abac = new EntityAuthorizationService(identity, "abac", trace, createAbility);
    const claims = new EntityAuthorizationService(identity, "claims", trace, createAbility);
    const key = { id: "orbit-launch" };

    await expect(service.get("Project", key, abac))
      .resolves.toMatchObject({ ok: false, error: { kind: "denied" } });
    await expect(service.get("Project", key, claims))
      .resolves.toMatchObject({ ok: true, value: { props: key } });
    await expect(service.get("Project", key, abac))
      .resolves.toMatchObject({ ok: false, error: { kind: "denied" } });
  });

  it("preserves ordered allow and deny rules, including a higher-priority exception", async () => {
    await using fixture = await setup();
    const { db, entitySchema } = fixture;
    const entityType = entitySchema.getEntityTypeOrThrow("Project");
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
    const { sql, params } = accessibleBy(ability, "abac", "read", entityType);
    expect(
      (await db.query<{ id: string }>(`SELECT id FROM projects WHERE ${sql} ORDER BY id`, params))
        .rows.map(row => row.id),
    ).toEqual(["atlas", "orbit-launch"]);
    cannot("read", "Project");
    can("read", "Project", { id: "studio" });
    const exception = accessibleBy(build(), "abac", "read", entityType);
    expect(
      (await db.query(
        `SELECT id FROM projects WHERE ${exception.sql}`,
        exception.params,
      )).rows,
    ).toEqual([{ id: "studio" }]);
  });

  describe("when using ReBAC project membership", () => {
    it("uses tenant and project administrator membership", async () => {
      await using fixture = await setup();
      const { entitySchema } = fixture;
      const entityType = entitySchema.getEntityTypeOrThrow("Project");
      const alice = defaultSeeds.users[0];
      const ability = compileAbilitySource(findScenario("rebac")!.abilitySource)(alice);
      const allowed = projects.filter(
        project => inspectAbility(ability, "rebac", "update", "Project", project).allowed,
      );
      expect(allowed.map(project => project.id)).toEqual(["atlas", "studio"]);
      const { sql, params } = accessibleBy(ability, "rebac", "update", entityType);
      expect(sql).toContain("EXISTS");
      expect(params).toEqual(["tenant-1", "alice", "projectAdmin"]);
    });
  });
});

async function setup() {
  const db = resultValue(await createPostgresDb(DEFAULT_SCHEMA_SQL, defaultSeeds));
  try {
    const entitySchemaService = createEntitySchemaService(db);
    const entitySchema = await entitySchemaService.load();
    return {
      db,
      entitySchema,
      entitySchemaService,
      async [Symbol.asyncDispose]() {
        await db.close();
      },
    };
  }
  catch (error) {
    await db.close();
    throw error;
  }
}
