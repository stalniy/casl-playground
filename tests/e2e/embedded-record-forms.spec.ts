import { Ensure, equals, includes, not } from "@serenity-js/assertions";
import { Navigate, isEnabled, isVisible } from "@serenity-js/web";
import { test } from "./screenplay/test";
import {
  allowMembershipManagement,
  enableUserMembershipForms,
  restrictMembershipManagement,
  savedChanges,
} from "./screenplay/api";
import { playground } from "./screenplay/playground.serenity";
import { recordForm as form } from "./screenplay/records.serenity";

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
    Ensure.that(form.section("members"), isVisible()),
    form.add("ProjectMembership"),
    form.choose("tenantId", "tenant-1", "New ProjectMembership"),
    Ensure.that(form.enclosingProjectValue(), equals("[\"atlas\"]")),
    Ensure.that(form.enclosingProject(), not(isEnabled())),
    form.choose("userId → User", "[\"maya\"]", "New ProjectMembership"),
    form.choose("role", "viewer", "New ProjectMembership"),
    form.cancel(),
    form.open("Atlas API", "Project"),
    Ensure.that(form.sectionCount("New ProjectMembership"), equals(0)),
    form.add("ProjectMembership"),
    form.choose("tenantId", "tenant-1", "New ProjectMembership"),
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

test("preserves restricted references and makes children of read-only parents read-only", async ({ actor }) => {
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
