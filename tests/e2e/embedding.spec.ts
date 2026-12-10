import { test } from '@serenity-js/playwright-test';
import { Ensure, equals, includes, isPresent } from '@serenity-js/assertions';
import { Navigate, Page, isVisible } from '@serenity-js/web';
import { addEmbeddedPlayground, embeddedView, fetchHostPath, hostWorkerController, loadPlaygroundScript, moveEmbeddedPlayground, registerHostWorker, removeEmbeddedPlayground, setNarrowViewport, workerScope } from './embedded-view';
import * as view from './view';

test.describe('Embedding and deployment', () => {
  test('embedded instances use public properties and isolated state', async ({ actor }) => {
    const first = embeddedView('embed-example');
    const second = embeddedView('second-embed');
    await actor.attemptsTo(
      view.open('/embed.html'),
      Ensure.that(first.mode(), equals('compact')),
      Ensure.that(view.application(), isVisible()),
      first.authorization(),
      Ensure.that(first.authorizationSource(), includes('rulesFor')),
      addEmbeddedPlayground('second-embed', {
        'worker-url': '/casl-worker.js',
        'worker-scope': '/',
        'api-base': '/api/casl-playground',
        scenario: 'abac',
        identity: 'noah',
        theme: 'dark',
      }),
      Ensure.eventually(second.ready(), isPresent()),
      first.selectTheme('light'),
      first.scenario('ABAC'),
      first.application(),
      Ensure.that(first.projectCount('Atlas API'), equals(1)),
      Ensure.that(second.projectCount('Orbit Launch'), equals(1)),
      Ensure.that(second.theme(), equals('dark')),
      Ensure.that(first.theme(), equals('light')),
      first.editProject('Atlas API', 'archived'),
      second.actAs('alice'),
      Ensure.that(second.projectStatus('Atlas API'), equals('active')),
      moveEmbeddedPlayground('embed-example'),
      Ensure.eventually(first.projectCount('Atlas API'), equals(1)),
      Ensure.that(first.projectStatus('Atlas API'), equals('archived')),
    );
  });

  test('host Service Worker handles unrelated requests and hosts the playground API', async ({ actor }) => {
    const conflicting = embeddedView('host-conflict');
    const managed = embeddedView('host-managed');
    await actor.attemptsTo(
      Navigate.to('/host/'),
      registerHostWorker(),
      Navigate.reloadPage(),
      Ensure.eventually(hostWorkerController(), includes('/host/host-sw.js')),
      loadPlaygroundScript(),
      addEmbeddedPlayground('host-conflict', {
        'worker-url': '/casl-worker.js',
        'worker-scope': '/host/',
        'api-base': '/host/api',
      }),
      Ensure.eventually(conflicting.error(), includes('already has a Service Worker')),
      removeEmbeddedPlayground('host-conflict'),
      addEmbeddedPlayground('host-managed', { 'api-base': '/host/api' }),
      Ensure.eventually(managed.ready(), isPresent()),
      Ensure.that(managed.projectCount('Atlas API'), equals(1)),
      fetchHostPath('/host/host-owned'),
      Ensure.that(view.lastApiBody(), equals('host worker response')),
      fetchHostPath('/host/outside'),
      Ensure.that(view.lastApiBody(), includes('Documentation host')),
      fetchHostPath('/host/api-like/projects'),
      Ensure.that(view.lastApiStatus(), equals(404)),
      fetchHostPath('/host/api/health'),
      Ensure.that(view.lastApiBody(), includes('casl-playground')),
      Ensure.that(hostWorkerController(), includes('/host/host-sw.js')),
    );
  });

  test('subdirectory deployment works at a narrow viewport', async ({ actor }) => {
    await actor.attemptsTo(
      setNarrowViewport(),
      view.open('/nested/?scenario=abac'),
      Ensure.that(workerScope(), includes('/nested/')),
      Ensure.that(view.projectCount('Atlas API'), equals(1)),
      view.selectArea('Inspector'),
      Ensure.that(view.areaIsActive('Inspector'), equals('true')),
      Ensure.that(view.areaIsActive('Application'), equals('false')),
      Ensure.that(view.requestCount('GET', '/projects').as(count => count > 0), equals(true)),
      view.selectArea('Authorization'),
      view.scenario('RBAC'),
      Navigate.back(),
      Ensure.that(Page.current().url().href, includes('scenario=abac')),
      Ensure.that(view.selectedScenario('ABAC'), equals('true')),
      view.selectArea('Application'),
      Ensure.that(view.projectCount('Atlas API'), equals(1)),
      Ensure.that(view.projectCount('Orbit Launch'), equals(0)),
    );
  });
});
