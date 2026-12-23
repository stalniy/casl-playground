import { Ensure, equals, includes, not } from "@serenity-js/assertions";
import { isEnabled } from "@serenity-js/web";
import { test } from "./screenplay/test";
import {
  attemptToDeleteUser,
  deletionStatus,
  generateModelSeeds,
  saveAbility,
  sessionHeaders,
} from "./screenplay/api";
import { answerNextConfirmation } from "./screenplay/browser";
import { schemaEditor as editor } from "./screenplay/editors.serenity";
import { playground } from "./screenplay/playground.serenity";

test("generates realistic seeds inside the service worker", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    Ensure.that(
      generateModelSeeds(`
        ALTER TABLE users ADD COLUMN email TEXT NOT NULL;
        CREATE TABLE teams (
          code TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          "ownerId" TEXT NOT NULL REFERENCES users(id)
        );
      `).as(seeds =>
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(seeds.users[0].email))
        && seeds.users.some(user => user.id === seeds.teams[0].ownerId)),
      equals(true),
    ),
  );
});

test("generated entities, identity protection, and schema activation", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    Ensure.that(playground.entities(), includes("Project")),
    Ensure.that(playground.entities(), includes("Workspace")),
    Ensure.that(playground.entities(), includes("User")),
    Ensure.that(playground.entities(), not(includes("ProjectMembership"))),
    Ensure.that(playground.records(), includes("Atlas API")),
    playground.showSchema(),
    Ensure.that(playground.schemaDescription(), includes("Built-in User table")),
    playground.chooseEntity("User"),
    Ensure.that(playground.deleteActionFor("Alice Morgan", "User"), not(isEnabled())),
  );
});

test("applies custom SQL and seeds while keeping the saved ability", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    Ensure.that(
      sessionHeaders().as(headers => Boolean(headers["x-playground-session"])),
      equals(true),
    ),
    saveAbility(`import { AbilityBuilder, createMongoAbility } from '@casl/ability';
    export function rulesFor(user) {
      const { can, build } = new AbilityBuilder(createMongoAbility);
      can('manage', 'Team'); can('read', 'User'); return build();
    }`),
    playground.showSchema(),
    editor.setSchemaAndSeeds(
      "CREATE TABLE teams (code TEXT PRIMARY KEY, name TEXT NOT NULL, ownerId TEXT REFERENCES users(id));",
      {
        users: [{ id: "alice", name: "Alice", role: "projectAdmin", tenantId: "tenant-1" }],
        teams: [{ code: "core", name: "Core", ownerId: "alice" }],
      },
    ),
    answerNextConfirmation(true),
    editor.apply("Team"),
    Ensure.that(playground.entities(), includes("Team")),
    playground.chooseEntity("Team"),
    Ensure.eventually(playground.records(), includes("Core")),
    attemptToDeleteUser("alice"),
    Ensure.that(deletionStatus(), equals(400)),
  );
});
