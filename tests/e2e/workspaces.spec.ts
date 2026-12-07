import { test } from '@serenity-js/playwright-test';
import { Ensure, contain, equals, includes, not } from '@serenity-js/assertions';
import { isEnabled } from '@serenity-js/web';
import * as view from './view';

test.describe('Authorized workspace navigation and project filtering', () => {
  test('navigation and project lists follow identity permissions', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Alice'),
      Ensure.that(view.workspaceNames(), equals(['All projects'])),
      Ensure.that(view.projectWorkspace('Atlas API'), equals('Restricted workspace')),
      Ensure.that(view.deleteIsEnabled('Atlas API'), not(isEnabled())),
      view.actAs('Eli'),
      Ensure.that(view.workspaceNames(), contain('Platform')),
      Ensure.that(view.workspaceNames(), contain('Design')),
      Ensure.that(view.projectWorkspace('Atlas API'), equals('Platform')),
      Ensure.that(view.projectWorkspace('Design System'), equals('Design')),
      view.workspace('Platform'),
      Ensure.that(view.projectCount('Atlas API'), equals(1)),
      Ensure.that(view.projectCount('Design System'), equals(0)),
      Ensure.that(view.trace(), includes('platform')),
      view.sendApi({ path: '/projects?workspaceId=orbit', identity: 'eli' }),
      Ensure.that(view.lastApiStatus(), equals(200)),
      Ensure.that(view.lastApiBody(), equals([])),
      view.sendApi({ path: '/projects?workspaceId=', identity: 'eli' }),
      Ensure.that(view.lastApiStatus(), equals(400)),
    );
  });

  test('Authorization panel follows the selected resource', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Eli'),
      view.workspace('Platform'),
      Ensure.that(view.resourceAttributes(), includes('Platform')),
      view.clickProjectName('Beacon Dashboard'),
      Ensure.that(view.resourceAttributes(), includes('Beacon Dashboard')),
    );
  });

  test('workspace edits and new project permissions update navigation', async ({ actor }) => {
    await actor.attemptsTo(
      view.open(),
      view.scenario('ABAC'),
      view.actAs('Eli'),
      view.workspace('Platform'),
      view.renameWorkspace('Core Platform'),
      Ensure.that(view.workspaceIsSelected('Core Platform'), equals('true')),
      Ensure.that(view.projectCount('Atlas API'), equals(1)),
      view.createWorkspace('Empty workspace'),
      view.workspace('Empty workspace'),
      Ensure.that(view.emptyProjects().text(), includes('No projects visible')),
      view.saveAbility(source => source.replace(
        "can('manage', ['Workspace', 'Project'], { tenantId: user.tenantId });",
        "can('manage', ['Workspace', 'Project'], { tenantId: user.tenantId });\n      can('create', 'Project', { tenantId: user.tenantId });",
      )),
      view.createProject('A new project', 'Empty workspace'),
      Ensure.that(view.projectCount('A new project'), equals(1)),
      view.actAs('Noah'),
      Ensure.that(view.projectCount('Orbit Launch'), equals(1)),
      Ensure.that(view.workspaceIsSelected('All projects'), equals('true')),
      Ensure.that(view.workspaceNames(), not(contain('Design'))),
      Ensure.that(view.projectCount('A new project'), equals(0)),
    );
  });
});
