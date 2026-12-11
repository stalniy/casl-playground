import { Ensure, equals, includes, not } from "@serenity-js/assertions";
import { Navigate, isEnabled, isVisible } from "@serenity-js/web";
import { test } from "./screenplay/test";
import {
  allowMembershipManagement,
  enableUserMembershipForms,
  restrictMembershipManagement,
  savedChanges,
  useRecursiveReferences,
} from "./screenplay/api";
import { playground } from "./screenplay/playground.serenity";
import { recordForm as form } from "./screenplay/records.serenity";

test("stages memberships from a read-only parent, retains failed drafts, and saves from both sides", async ({ actor }) => {
  test.setTimeout(60_000);
  await actor.attemptsTo(
    playground.open(),
    enableUserMembershipForms(),
    allowMembershipManagement(),
    Navigate.reloadPage(),
    form.open("Atlas API", "Project"),
    Ensure.that(form.nameField(), not(isEnabled())),
    Ensure.that(form.multiSelectCount(), equals(0)),
    Ensure.that(form.section("members"), isVisible()),
    form.add("ProjectMembership"),
    Ensure.that(form.enclosingProjectValue(), equals("[\"atlas\"]")),
    Ensure.that(form.enclosingProject(), not(isEnabled())),
    form.choose("userId → User", "[\"maya\"]", "New ProjectMembership"),
    form.choose("role", "viewer", "New ProjectMembership"),
    form.cancel(),
    form.open("Atlas API", "Project"),
    Ensure.that(form.sectionCount("New ProjectMembership"), equals(0)),
    form.add("ProjectMembership"),
    form.choose("userId → User", "[\"alice\"]", "New ProjectMembership"),
    form.choose("role", "viewer", "New ProjectMembership"),
    form.saveDuplicate(),
    Ensure.that(form.error(), includes("duplicate key")),
    Ensure.that(form.relationValue("role", "New ProjectMembership"), equals("viewer")),
    form.choose("userId → User", "[\"maya\"]", "New ProjectMembership"),
    form.save(),
    Ensure.that(savedChanges().as(body => Object.hasOwn(body, "data")), equals(false)),
    playground.chooseEntity("User"),
    form.open("Maya Patel", "User"),
    Ensure.that(form.membershipProject(), not(isEnabled())),
    form.changeMembershipRole("atlas", "projectAdmin"),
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

test("renders recursive declarations, separate incoming references, and cycle boundaries", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    useRecursiveReferences(),
    Navigate.reloadPage(),
    playground.chooseEntity("Project"),
    form.open("Atlas API", "Project"),
    form.reviewSection("notes (source)"),
    Ensure.that(form.section("notes (source)"), isVisible()),
    form.reviewSection("notes (target)"),
    Ensure.that(form.section("notes (target)"), isVisible()),
    form.reviewSection("history"),
    Ensure.that(form.section("history"), isVisible()),
    Ensure.that(form.sectionCount("recursive"), equals(0)),
    Ensure.that(form.sectionCount("memberships"), equals(0)),
    Ensure.that(
      form.relation("projectId, userId → ProjectMembership", "AuditEntry fields"),
      not(isEnabled()),
    ),
    Ensure.that(form.relation("previous → AuditEntry", "AuditEntry fields"), isEnabled()),
    form.add("AuditEntry"),
    Ensure.that(
      form.relationValue("projectId, userId → ProjectMembership", "New AuditEntry"),
      equals("[\"atlas\",\"alice\"]"),
    ),
    Ensure.that(
      form.relation("projectId, userId → ProjectMembership", "New AuditEntry"),
      not(isEnabled()),
    ),
    form.cancel(),
  );
});

test("preserves restricted references and makes children without mutation grants read-only", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    restrictMembershipManagement(),
    Navigate.reloadPage(),
    form.open("Beacon Dashboard", "Project"),
    Ensure.that(form.relation("role"), not(isEnabled())),
    Ensure.that(form.removeAction("ProjectMembership"), not(isEnabled())),
    Ensure.that(form.addAction("ProjectMembership"), not(isEnabled())),
    form.cancel(),
    form.open("Atlas API", "Project"),
    Ensure.that(form.relationValue("userId → User"), equals("__preserve")),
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
