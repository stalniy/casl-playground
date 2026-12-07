import { test } from '@serenity-js/playwright-test';
import { Ensure, equals, not } from '@serenity-js/assertions';
import { isEnabled } from '@serenity-js/web';
import * as view from './view';

test.describe('Default project permissions in the Application', () => {
  for (const scenario of ['Claims', 'Actions / Subjects', 'RBAC']) {
    test(`${scenario}: identity grant allows project editing across tenants`, async ({ actor }) => {
      await actor.attemptsTo(
        view.open(),
        view.scenario(scenario),
        view.actAs('Alice'),
        Ensure.that(view.projectCount('Orbit Launch'), equals(1)),
        Ensure.that(view.editIsEnabled('Orbit Launch'), isEnabled()),
        view.editProject('Orbit Launch', 'archived'),
        Ensure.that(view.projectStatus('Orbit Launch'), equals('archived')),
        Ensure.that(view.requestCount('PATCH', '/projects/orbit-launch', 200), equals(1)),
        view.actAs('Maya'),
        Ensure.that(view.editIsEnabled('Atlas API'), not(isEnabled())),
        view.compose({ method: 'PATCH', path: '/projects/atlas', identity: 'maya', body: { status: 'archived' } }),
        Ensure.that(view.requestCount('PATCH', '/projects/atlas', 403), equals(1)),
        Ensure.that(view.projectStatus('Atlas API'), equals('active')),
      );
    });
  }

  test('ABAC allows same tenant edits and denies viewer edits', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Alice'),
      Ensure.that(view.editIsEnabled('Atlas API'), isEnabled()),
      view.editProject('Atlas API', 'archived'),
      view.actAs('Maya'),
      Ensure.that(view.projectStatus('Atlas API'), equals('archived')),
      Ensure.that(view.editIsEnabled('Atlas API'), not(isEnabled())),
      view.compose({ method: 'PATCH', path: '/projects/atlas', identity: 'maya', body: { status: 'active' } }),
      Ensure.that(view.requestCount('PATCH', '/projects/atlas', 403), equals(1)),
      Ensure.that(view.projectStatus('Atlas API'), equals('archived')),
    );
  });

  test('ABAC hides another tenant project and rejects manual requests', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Alice'),
      Ensure.that(view.projectCount('Orbit Launch'), equals(0)),
      view.compose({ path: '/projects/orbit-launch', identity: 'alice' }),
      Ensure.that(view.requestCount('GET', '/projects/orbit-launch', 403), equals(1)),
      view.compose({ method: 'PATCH', path: '/projects/orbit-launch', identity: 'alice', body: { status: 'archived' } }),
      Ensure.that(view.requestCount('PATCH', '/projects/orbit-launch', 403), equals(1)),
      view.actAs('Noah'),
      Ensure.that(view.projectStatus('Orbit Launch'), equals('active')),
      Ensure.that(view.editIsEnabled('Orbit Launch'), isEnabled()),
    );
  });

  for (const approach of ['Denormalized', 'SQL relations'] as const) {
    test(`ReBAC ${approach}: project admin edits only assigned projects`, async ({ actor }) => {
      await actor.attemptsTo(
        view.open(),
        view.scenario('ReBAC'),
        view.relationship(approach),
        view.actAs('Alice'),
        Ensure.that(view.editIsEnabled('Design System'), isEnabled()),
        Ensure.that(view.editIsEnabled('Beacon Dashboard'), not(isEnabled())),
        view.editProject('Design System', 'active'),
        Ensure.that(view.projectStatus('Design System'), equals('active')),
        view.compose({ method: 'PATCH', path: '/projects/beacon', identity: 'alice', body: { status: 'archived' } }),
        Ensure.that(view.requestCount('PATCH', '/projects/beacon', 403), equals(1)),
        view.actAs('Maya'),
        Ensure.that(view.editIsEnabled('Beacon Dashboard'), isEnabled()),
        Ensure.that(view.editIsEnabled('Atlas API'), not(isEnabled())),
        view.sendApi({ method: 'PATCH', path: '/projects/atlas', identity: 'maya', body: { status: 'archived' } }),
        Ensure.that(view.lastApiStatus(), equals(403)),
        Ensure.that(view.projectStatus('Atlas API'), equals('active')),
      );
    });
  }
});
