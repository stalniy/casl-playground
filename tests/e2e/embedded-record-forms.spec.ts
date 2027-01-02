import { expect } from "@playwright/test";
import { Ensure, equals, includes, not } from "@serenity-js/assertions";
import { Navigate, isEnabled, isVisible } from "@serenity-js/web";
import type { EntitySchema } from "../../src/app/domain.ts";
import { test } from "./screenplay/test.ts";
import {
  allowMembershipManagement,
  apiRequest,
  enableUserMembershipForms,
  restrictMembershipManagement,
  savedChanges,
} from "./screenplay/api.ts";
import { playground } from "./screenplay/playground.serenity.ts";
import { recordForm as form } from "./screenplay/records.serenity.ts";

test("stages memberships with parent update rights, retains failed drafts, and saves from both sides", async ({ actor }) => {
  test.setTimeout(60_000);
  await actor.attemptsTo(
    playground.open(),
    enableUserMembershipForms(),
    allowMembershipManagement(),
    Navigate.reloadPage(),
    form.open("Atlas API", "Project"),
    Ensure.that(form.nameField(), isEnabled()),
    Ensure.that(playground.entities(), not(includes("ProjectMembership"))),
    Ensure.that(form.multiSelectCount(), equals(0)),
    Ensure.that(form.section("Members"), isVisible()),
    form.add("ProjectMembership"),
    Ensure.that(form.enclosingProject(), not(isVisible())),
    form.choose("User", "[\"maya\"]", "New ProjectMembership"),
    form.choose("role", "viewer", "New ProjectMembership"),
    form.cancel(),
    form.open("Atlas API", "Project"),
    Ensure.that(form.sectionCount("New ProjectMembership"), equals(0)),
    form.add("ProjectMembership"),
    form.choose("User", "[\"alice\"]", "New ProjectMembership"),
    form.choose("role", "viewer", "New ProjectMembership"),
    form.saveDuplicate(),
    Ensure.that(form.error(), includes("duplicate key")),
    Ensure.that(form.relationValue("role", "New ProjectMembership"), equals("viewer")),
    form.choose("User", "[\"maya\"]", "New ProjectMembership"),
    form.save(),
    Ensure.that(savedChanges().as(body => Object.hasOwn(body, "data")), equals(false)),
    playground.chooseEntity("User"),
    form.open("Maya Patel", "User"),
    Ensure.that(form.membershipProject(), equals("Atlas API")),
    form.changeMembershipRole("Atlas API", "projectAdmin"),
    form.save(),
    playground.chooseEntity("Project"),
    form.open("Atlas API", "Project"),
    Ensure.eventually(form.membershipRoleCount("projectAdmin"), equals(2)),
    form.removeLastMembership(),
    form.save(),
    form.open("Atlas API", "Project"),
    Ensure.that(form.embeddedRecordCount(), equals(1)),
  );
});

test("preserves restricted references and disables editing read-only parents", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    restrictMembershipManagement(),
    Navigate.reloadPage(),
    Ensure.eventually(form.editAction("Beacon Dashboard", "Project"), isVisible()),
    Ensure.that(form.editAction("Beacon Dashboard", "Project"), not(isEnabled())),
    form.open("Atlas API", "Project"),
    Ensure.that(form.readOnlyValue("Members"), equals("Restricted record")),
    form.choose("role", "viewer"),
    Ensure.that(form.relationValue("role"), equals("viewer")),
    form.save(),
    Ensure.that(savedChanges().as(body => Object.hasOwn(body, "data")), equals(false)),
    Ensure.that(
      savedChanges().as(body => body.children[0].operations[0].data),
      equals({ role: "viewer" }),
    ),
  );
});

test("retargets a note through sourceNotes without changing its enclosing project", async ({ actor }) => {
  test.setTimeout(60_000);
  await actor.attemptsTo(playground.open(), allowMembershipManagement());
  const schema = await actor.answer(apiRequest("/entity-schema"));
  expect(schema.status).toBe(200);
  const { sql, seeds: storedSeeds } = JSON.parse(schema.text);
  const seeds = JSON.parse(storedSeeds);
  seeds.notes = [{ code: "linked", sourceProjectId: "atlas", targetProjectId: "beacon" }];
  const applied = await actor.answer(apiRequest("/entity-schema", "PUT", {
    sql: `${sql}
      CREATE TABLE notes (
        code text PRIMARY KEY,
        "sourceProjectId" text NOT NULL CONSTRAINT notes_source_fk REFERENCES projects(id),
        "targetProjectId" text NOT NULL CONSTRAINT notes_target_fk REFERENCES projects(id)
      );
      COMMENT ON TABLE projects IS '@embed(notes via notes_source_fk as "sourceNotes", notes via notes_target_fk as "targetNotes") @bind("tenantId" = actor.tenantId)';
    `,
    seeds,
  }));
  expect(applied.status, applied.text).toBe(200);
  const { entities } = JSON.parse(applied.text) as EntitySchema;
  const source = entities.find(entity => entity.table === "projects")!.embeddings!
    .find(embedding => embedding.field === "sourceNotes")!;

  await actor.attemptsTo(
    Navigate.reloadPage(),
    form.open("Atlas API", "Project"),
    Ensure.that(form.relation("sourceProjectId → Project", "sourceNotes"), not(isVisible())),
    Ensure.that(form.relationValue("targetProjectId → Project", "sourceNotes"), equals("[\"beacon\"]")),
    form.choose("targetProjectId → Project", "[\"studio\"]", "sourceNotes"),
    form.save(),
  );
  const rejected = await actor.answer(apiRequest("/entities/projects", "PUT", {
    action: "update",
    key: { id: "atlas" },
    children: [{ field: "sourceNotes", foreignKey: source.foreignKeys[0], operations: [{
      action: "update",
      key: { code: "linked" },
      data: { sourceProjectId: "beacon" },
    }] }],
  }));
  expect(rejected.status, rejected.text).toBe(400);
  expect(JSON.parse(rejected.text)).toMatchObject({ code: "immutable_key_changed" });

  const project = async (id: string) => {
    const key = encodeURIComponent(JSON.stringify({ id }));
    const response = await actor.answer(apiRequest(`/entities/projects/${key}`));
    expect(response.status, response.text).toBe(200);
    return JSON.parse(response.text);
  };
  const note = { code: "linked", sourceProjectId: "atlas", targetProjectId: "studio" };
  expect((await project("atlas")).sourceNotes).toEqual([note]);
  expect((await project("beacon")).targetNotes).toEqual([]);
  expect((await project("studio")).targetNotes).toEqual([note]);
});
