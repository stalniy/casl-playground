import { test } from '@serenity-js/playwright-test';
import { Ensure, contain, equals, not } from '@serenity-js/assertions';
import { isEnabled, Selected } from '@serenity-js/web';
import * as view from './view';

test.describe('Workspace and user state', () => {
  test('workspace changes persist and concurrent creation is serialized', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Eli'),
      view.createWorkspace('Sync lab'),
      view.createWorkspacesConcurrently(['One', 'Two', 'Three']),
      Ensure.that(view.concurrentStatuses(), equals([201, 201, 201])),
      view.stopServiceWorker(),
      view.reload(),
      view.actAs('Eli'),
      Ensure.that(view.workspaceNames(), contain('Sync lab')),
      Ensure.that(view.workspaceNames(), contain('One')),
      Ensure.that(view.workspaceNames(), contain('Two')),
      Ensure.that(view.workspaceNames(), contain('Three')),
      view.downloadDatabase(),
      view.workspace('One'),
      view.renameWorkspace('Renamed'),
      Ensure.that(view.workspaceIsSelected('Renamed'), equals('true')),
      view.deleteWorkspace('Renamed'),
      Ensure.that(view.workspaceNames(), not(contain('Renamed'))),
      view.sendApi({ method: 'DELETE', path: '/workspaces/platform', identity: 'eli' }),
      Ensure.that(view.lastApiStatus(), equals(409)),
    );
  });

  test('scenario reset and session reset have different scopes', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Eli'),
      view.createWorkspace('Sync lab'),
      view.scenario('RBAC'),
      view.scenario('ABAC'),
      Ensure.that(view.workspaceNames(), contain('Sync lab')),
      view.resetScenario(),
      Ensure.that(view.workspaceNames(), not(contain('Sync lab'))),
      view.scenario('RBAC'),
      view.createWorkspace('Other scenario'),
      view.resetSession(),
      Ensure.that(view.workspaceNames(), not(contain('Other scenario'))),
    );
  });

  test('new user persists and can gain project admin access', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ReBAC'),
      view.actAs('Eli'),
      view.click('Add user'),
      Ensure.eventually(view.newUserNameHasFocus(), equals(true)),
      Ensure.that(Selected.valueOf(view.dialogField('Add user', 'role')), equals('viewer')),
      Ensure.that(Selected.valueOf(view.dialogField('Add user', 'tenant')), equals('tenant-1')),
      view.completeNewUser('Jordan Lee'),
      Ensure.that(view.currentUser(), equals('eli')),
      Ensure.that(view.userChoices().as(choices => choices.some(choice => choice.includes('Jordan Lee'))), equals(true)),
      view.sendApi({ method: 'POST', path: '/users', identity: 'eli', body: { name: 'Wrong tenant', role: 'viewer', tenantId: 'unknown' } }),
      Ensure.that(view.lastApiStatus(), equals(400)),
      view.reload(),
      view.actAs('Jordan'),
      Ensure.that(view.editIsEnabled('Design System'), not(isEnabled())),
      view.actAs('Eli'),
      view.clickProject('Design System', 'Members'),
      view.selectDialog('Project members · Design System', 'user', view.userId('Jordan')),
      view.clickDialog('Project members · Design System', 'Add project admin'),
      view.actAs('Jordan'),
      Ensure.that(view.editIsEnabled('Design System'), isEnabled()),
      view.sendApi({ method: 'PATCH', path: '/projects/studio', body: { status: 'active' } }),
      Ensure.that(view.lastApiStatus(), equals(200)),
    );
  });

  test('users are isolated by scenario and removed by reset', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ReBAC'),
      view.actAs('Eli'),
      view.addUser('Jordan Lee'),
      view.scenario('ABAC'),
      Ensure.that(view.userChoices().as(choices => choices.some(choice => choice.includes('Jordan Lee'))), equals(false)),
      view.scenario('ReBAC'),
      view.actAs('Jordan'),
      Ensure.that(view.userChoices().as(choices => choices.some(choice => choice.includes('Jordan Lee'))), equals(true)),
      view.compose({ path: '/projects/studio' }),
      view.actAs('Eli'),
      view.selectRequest('GET', '/projects/studio'),
      view.replay(),
      Ensure.that(view.composerSelection('identity'), equals(view.userId('Jordan'))),
      view.cancelComposed(),
      view.actAs('Jordan'),
      view.resetScenario(),
      Ensure.that(view.userChoices().as(choices => choices.some(choice => choice.includes('Jordan Lee'))), equals(false)),
      Ensure.that(view.currentUser(), equals('alice')),
    );
  });
});
