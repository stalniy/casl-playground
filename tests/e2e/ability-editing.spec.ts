import { test } from '@serenity-js/playwright-test';
import { Ensure, equals, includes, isPresent, not } from '@serenity-js/assertions';
import { isEnabled } from '@serenity-js/web';
import * as view from './view';

test.describe('Editing ability rules', () => {
  test('edited ABAC rules change controls, SQL results, and HTTP decisions', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      Ensure.that(view.abilityHighlight(), isPresent()),
      view.saveAbility(source => source
        .replace('const { can, build }', 'const { can, cannot, build }')
        .replace('return build();', "cannot('read', 'Project', { name: 'Design System' });\n    cannot('update', 'Project', { id: 'atlas' });\n    cannot('update', 'Project', { name: 'Restricted name' });\n    return build();")),
      Ensure.that(view.projectCount('Design System'), equals(0)),
      view.sendApi({ path: '/projects' }),
      Ensure.that(view.lastApiBody().as(body => (body as { name: string }[]).map(item => item.name).includes('Design System')), equals(false)),
      Ensure.that(view.editIsEnabled('Atlas API'), not(isEnabled())),
      view.sendApi({ method: 'PATCH', path: '/projects/atlas', body: { status: 'archived' } }),
      Ensure.that(view.lastApiStatus(), equals(403)),
      view.sendApi({ method: 'PATCH', path: '/projects/beacon', body: { name: 'Restricted name' } }),
      Ensure.that(view.lastApiStatus(), equals(403)),
      view.sendApi({ path: '/projects/beacon' }),
      Ensure.that(view.lastApiBody().as(body => (body as { name: string }).name), equals('Beacon Dashboard')),
      view.attemptAbility(source => source.replace('return build();', 'unsupported();\n    return build();')),
      Ensure.that(view.abilityError(), includes('Unsupported statement')),
      view.click('Discard changes'),
      Ensure.that(view.projectCount('Design System'), equals(0)),
      view.reload(),
      view.scenario('RBAC'),
      view.scenario('ABAC'),
      Ensure.that(view.projectCount('Design System'), equals(0)),
      view.restoreAbility(),
      Ensure.that(view.projectCount('Design System'), equals(1)),
    );
  });

  test('saved ABAC source is shown in canonical exported form', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.sendApi({ method: 'PUT', path: '/ability' }, view.abilitySource().as(source => ({ source: source.replace('export function rulesFor', 'function abac') }))),
      Ensure.that(view.lastApiStatus(), equals(200)),
      view.reload(),
      Ensure.that(view.abilitySource(), includes('export function rulesFor(user: User)')),
      Ensure.that(view.abilityDraft(), includes('export function rulesFor(user: User)')),
      Ensure.that(view.abilitySaveButton(), not(isPresent())),
    );
  });

  test('API saves a typed AppAbility definition and keeps its source after reload', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.sendApi({ method: 'PUT', path: '/ability' }, view.abilitySource().as(source => ({
        source: source
          .replace("import { Ability, AbilityBuilder, createMongoAbility } from '@casl/ability';",
            "import { Ability, AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability';\n" +
            "type AppAbility = MongoAbility<['read' | 'update' | 'manage', 'Project' | 'Workspace']>;")
          .replace('function rulesFor(user: User)', 'function rulesFor(user: User): AppAbility')
          .replace('new AbilityBuilder(createMongoAbility)', 'new AbilityBuilder<AppAbility>(createMongoAbility)'),
      }))),
      Ensure.that(view.lastApiStatus(), equals(200)),
      view.reload(),
      Ensure.that(view.abilitySource(), includes('type AppAbility = MongoAbility<')),
      Ensure.that(view.abilityDraft(), includes('new AbilityBuilder<AppAbility>')),
      view.sendApi({ path: '/projects' }),
      Ensure.that(view.lastApiStatus(), equals(200)),
    );
  });

  test('Claims typed builder can deny updates', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('Claims'),
      Ensure.that(view.abilitySource(), includes('export function rulesFor(user: User)')),
      Ensure.that(view.abilitySource(), includes('AbilityBuilder<Ability<string>>')),
      view.saveAbility(source => source
        .replace('const { can, build }', 'const { can, cannot, build }')
        .replace('return build();', "cannot('update:project');\n    return build();")),
      Ensure.that(view.editIsEnabled('Atlas API'), not(isEnabled())),
      view.sendApi({ method: 'PATCH', path: '/projects/atlas', body: { status: 'archived' } }),
      Ensure.that(view.lastApiStatus(), equals(403)),
    );
  });
});
