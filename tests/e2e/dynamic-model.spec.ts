import { Ensure, equals, includes, not } from "@serenity-js/assertions";
import { LastScriptExecution, isEnabled } from "@serenity-js/web";
import { test } from "./screenplay/test";
import { attemptToDeleteUser, deletionStatus, saveAbility, sessionHeaders } from "./screenplay/api";
import { answerNextConfirmation, exposeMonaco } from "./screenplay/browser";
import { schemaEditor as editor } from "./screenplay/editors.serenity";
import { playground } from "./screenplay/playground.serenity";

test("users definition is protected inside the SQL editor", async ({ actor }) => {
  await actor.attemptsTo(
    exposeMonaco(),
    playground.open(),
    playground.showSchema(),
    editor.probeProtection(),
    Ensure.that(
      LastScriptExecution.result<{ before: string; protectedValue: string }>()
        .as(result => result.protectedValue === result.before),
      equals(true),
    ),
    Ensure.that(
      LastScriptExecution.result<{ after: string }>().as(result => result.after),
      includes("-- editable"),
    ),
    Ensure.eventually(editor.source(), includes("-- editable")),
    Ensure.that(editor.source(), not(includes("CREATE TABLE users"))),
  );
});

test("the first line after users is editable and rejected edits preserve the cursor", async ({ actor }) => {
  await actor.attemptsTo(
    exposeMonaco(),
    playground.open(),
    playground.showSchema(),
    editor.editFirstLine(),
    Ensure.that(editor.source(), includes("-- first editable line")),
    editor.editProtectedLine(),
    Ensure.that(
      editor.cursor().as(position => position && {
        lineNumber: position.lineNumber,
        column: position.column,
      }),
      equals({ lineNumber: 2, column: 4 }),
    ),
  );
});

test("generated entities, identity protection, and schema activation", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open(),
    Ensure.that(playground.entities(), includes("Project")),
    Ensure.that(playground.entities(), includes("WorkspaceMembership")),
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
    saveAbility(`import { AbilityBuilder, createMongoAbility } from '@casl/ability';\nexport function rulesFor(user) {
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
