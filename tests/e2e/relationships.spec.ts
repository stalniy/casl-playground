import { test } from '@serenity-js/playwright-test';
import { Ensure, equals, includes } from '@serenity-js/assertions';
import { isEnabled } from '@serenity-js/web';
import * as view from './view';

test.describe('Live relationship based access', () => {
  for (const approach of ['Denormalized', 'SQL relations'] as const) {
    test(`${approach}: existing project admin can edit`, async ({ actor }) => {
      await actor.attemptsTo(
        view.open(),
        view.scenario('ReBAC'),
        view.relationship(approach),
        view.actAs('Alice'),
        Ensure.that(view.editIsEnabled('Design System'), isEnabled()),
        view.sendApi({ method: 'PATCH', path: '/projects/studio', body: { status: 'active' } }),
        Ensure.that(view.lastApiStatus(), equals(200)),
      );
    });
  }

  test('changing relationships immediately changes object and SQL checks', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ReBAC'),
      view.actAs('Eli'),
      view.clickProject('Design System', 'Members'),
      view.clickDialog('Project members · Design System', 'Remove Alice Morgan'),
      view.clickProject('Design System', 'Members'),
      Ensure.that(view.dialogText('Project members · Design System'), includes('No project admins yet.')),
    );
    for (const relationships of ['denormalized', 'sql']) {
      await actor.attemptsTo(
        view.sendApi({ method: 'PATCH', path: '/projects/studio', identity: 'alice', relationships, body: { status: 'active' } }),
        Ensure.that(view.lastApiStatus(), equals(403)),
      );
    }
    await actor.attemptsTo(
      view.selectDialog('Project members · Design System', 'user', 'alice'),
      view.clickDialog('Project members · Design System', 'Add project admin'),
      view.clickProject('Design System', 'Members'),
      Ensure.that(view.dialogText('Project members · Design System'), includes('Alice Morgan')),
    );
    for (const relationships of ['denormalized', 'sql']) {
      await actor.attemptsTo(
        view.sendApi({ method: 'PATCH', path: '/projects/studio', identity: 'alice', relationships, body: { status: 'active' } }),
        Ensure.that(view.lastApiStatus(), equals(200)),
      );
    }
  });

  test('relationship management enforces permission and valid membership', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ReBAC'),
      view.actAs('Eli'),
      view.workspace('Design'),
      view.click('Workspace members'),
      view.selectDialog('Workspace members · Design', 'user', 'alice'),
      view.selectDialog('Workspace members · Design', 'operation', 'grant'),
      view.clickDialog('Workspace members · Design', 'Apply change'),
      Ensure.that(view.requestCount('PATCH', '/workspaces/design/relationships', 200), equals(1)),
      view.sendApi({ method: 'PATCH', path: '/workspaces/design/relationships', identity: 'alice', body: { kind: 'workspaceMember', userId: 'maya', enabled: true } }),
      Ensure.that(view.lastApiStatus(), equals(403)),
      view.sendApi({ method: 'PATCH', path: '/workspaces/design/relationships', identity: 'eli', body: { kind: 'invalid', userId: 'alice', enabled: true } }),
      Ensure.that(view.lastApiStatus(), equals(400)),
    );
  });
});
