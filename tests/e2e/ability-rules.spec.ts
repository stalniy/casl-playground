import { Ensure, equals, includes, not } from "@serenity-js/assertions";
import { isEnabled, isVisible } from "@serenity-js/web";
import { test } from "./screenplay/test.ts";
import { pageDefinesHarden, pageObjectPrototypeIsFrozen } from "./screenplay/browser.ts";
import { abilityEditor as editor } from "./screenplay/editors.serenity.ts";
import { playground } from "./screenplay/playground.serenity.ts";
import { findScenario } from "../../src/app/scenarios.ts";

test("the UI uses worker rules after saves, identity changes, restores, and scenario changes", async ({ actor }) => {
  const source = `
import { AbilityBuilder, createMongoAbility } from '@casl/ability';
import type { User } from './schema.ts'

export function defineAbility(user: User) {
  if (typeof document !== 'undefined') throw new Error('Policy executed in the page');
  const { can, build } = new AbilityBuilder(createMongoAbility);
  can('read', 'Project', { tenantId: user.tenantId });
  if (user.id === 'alice') can('create', 'Project');
  return build();
}`;

  await actor.attemptsTo(
    playground.open(),
    Ensure.eventually(playground.workerStatus(), isVisible()),
    Ensure.that(playground.records(), includes("Atlas API")),
    Ensure.that(playground.createAction("Project"), not(isEnabled())),
    Ensure.that(editor.source(), equals(findScenario("abac")!.abilitySource)),
  );
  const defaultSource = await actor.answer(editor.source());
  await actor.attemptsTo(
    editor.setSource(source, true),
    editor.save(),
    Ensure.that(editor.source(), equals(source)),
    Ensure.eventually(playground.createAction("Project"), isEnabled()),
    Ensure.that(pageDefinesHarden(), equals(false)),

    playground.chooseIdentity("noah"),
    Ensure.eventually(playground.records(), includes("Orbit Launch")),
    Ensure.eventually(playground.createAction("Project"), not(isEnabled())),

    playground.chooseIdentity("alice"),
    Ensure.eventually(playground.createAction("Project"), isEnabled()),
    editor.restoreDefault(),
    Ensure.that(editor.source(), equals(defaultSource)),
    Ensure.eventually(playground.createAction("Project"), not(isEnabled())),
    playground.chooseScenario("claims"),
    Ensure.eventually(editor.source(), equals(findScenario("claims")!.abilitySource)),
    playground.chooseEntity("User"),
    Ensure.eventually(playground.createAction("User"), isEnabled()),
    playground.chooseScenario("actions"),
    Ensure.eventually(editor.source(), equals(findScenario("actions")!.abilitySource)),
    playground.chooseScenario("rbac"),
    Ensure.eventually(editor.source(), equals(findScenario("rbac")!.abilitySource)),
    playground.chooseScenario("rebac"),
    Ensure.eventually(editor.source(), equals(findScenario("rebac")!.abilitySource)),
    Ensure.that(pageObjectPrototypeIsFrozen(), equals(false)),
  );
});
