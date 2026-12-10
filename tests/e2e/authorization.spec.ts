import { test } from '@serenity-js/playwright-test';
import { Ensure, equals, includes } from '@serenity-js/assertions';
import * as view from './view';

test.describe('ABAC authorization and request inspection', () => {
  test('project visibility and mutations respect identity, tenant, and action', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      Ensure.that(view.selectedScenario('ABAC'), equals('true')),
      view.scenario('ABAC'),
      view.actAs('Alice'),
      Ensure.that(view.projectCount('Atlas API'), equals(1)),
      Ensure.that(view.projectCount('Orbit Launch'), equals(0)),
      view.actAs('Maya'),
      Ensure.that(view.editIsEnabled('Atlas API').isEnabled(), equals(false)),
      view.actAs('Alice'),
      view.sendApi({ path: '/projects', identity: 'noah' }),
      Ensure.that(view.lastApiStatus(), equals(200)),
      Ensure.that(view.lastApiBody().as(body => (body as { name: string }[]).map(item => item.name)), equals(['Orbit Launch'])),
      view.sendApi({ path: '/projects/orbit-launch', identity: 'alice' }),
      Ensure.that(view.lastApiStatus(), equals(403)),
      view.sendApi({ method: 'PATCH', path: '/projects/orbit-launch', identity: 'alice', body: { status: 'archived' } }),
      Ensure.that(view.lastApiStatus(), equals(403)),
      view.sendApi({ method: 'PATCH', path: '/projects/atlas', identity: 'alice', body: { status: 'archived' } }),
      Ensure.that(view.lastApiStatus(), equals(200)),
      view.sendApi({ method: 'PATCH', path: '/projects/atlas', identity: 'alice', body: { tenantId: 'tenant-2' } }),
      Ensure.that(view.lastApiStatus(), equals(400)),
      view.sendApi({ method: 'DELETE', path: '/projects/atlas', identity: 'alice' }),
      Ensure.that(view.lastApiStatus(), equals(403)),
    );
  });

  test('a composed request can use an independent identity and be replayed', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Alice'),
      view.compose({ method: 'PATCH', path: '/projects/atlas', identity: 'maya', body: { name: 'Denied name' } }),
      Ensure.that(view.requestCount('PATCH', '/projects/atlas', 403), equals(1)),
      Ensure.that(view.currentUser(), equals('alice')),
      Ensure.that(view.trace(), includes('Denied')),
      view.requestDetails(),
      Ensure.that(view.requestBody(), includes('Denied name')),
      view.replay(),
      Ensure.that(view.composerSelection('method'), equals('PATCH')),
      Ensure.that(view.composerSelection('identity'), equals('maya')),
      Ensure.that(view.composerValue('body'), includes('Denied name')),
      view.setComposer('path', '/projects/beacon'),
      view.setComposer('body', '{"name":"Changed body"}'),
      view.setComposer('headers', '{"x-test":"replayed"}'),
      view.sendComposed(),
      Ensure.that(view.requestCount('PATCH', '/projects/beacon', 403), equals(1)),
      view.replay(),
      Ensure.that(view.composerValue('headers'), includes('replayed')),
      Ensure.that(view.composerValue('path'), equals('/projects/beacon')),
      Ensure.that(view.composerValue('body'), includes('Changed body')),
      view.selectComposer('identity', 'alice'),
      view.sendComposed(),
      Ensure.that(view.requestCount('PATCH', '/projects/beacon', 200), equals(1)),
      view.clearRequests(),
      Ensure.that(view.requestCount('PATCH', '/projects/beacon'), equals(0)),
    );
  });

  test('trace explains allowed and denied updates', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Alice'),
      view.compose({ method: 'PATCH', path: '/projects/atlas', identity: 'alice', body: { status: 'archived' } }),
      Ensure.that(view.trace(), includes('User identity')),
      Ensure.that(view.trace(), includes('CASL · Type check')),
      Ensure.that(view.trace(), includes('Authorization predicate')),
      Ensure.that(view.trace(), includes('SQLite · UPDATE')),
      Ensure.that(view.trace(), includes('HTTP 200')),
      view.selectedTraceRule(),
      Ensure.that(view.trace(), includes('Project')),
      view.compose({ method: 'PATCH', path: '/projects/orbit-launch', identity: 'alice', body: { status: 'archived' } }),
      Ensure.that(view.trace(), includes('Allowed')),
      Ensure.that(view.trace(), includes('0 returned')),
      Ensure.that(view.trace(), includes('HTTP 403')),
    );
  });
});
