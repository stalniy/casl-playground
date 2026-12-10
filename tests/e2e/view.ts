import { Interaction, Question, Task, Wait, the, type Actor, type Answerable } from '@serenity-js/core';
import { contain, equals, includes, isPresent, not } from '@serenity-js/assertions';
import { BrowseTheWebWithPlaywright, PlaywrightPage } from '@serenity-js/playwright';
import { Attribute, By, Click, Enter, ExecuteScript, LastScriptExecution, Navigate, PageElement, PageElements, Select, Selected, Text, Value } from '@serenity-js/web';
import type { Page } from '@playwright/test';

export type ApiRequest = { method?: string; path: string; identity?: string; scenario?: string; body?: unknown };
export type ApiResult = { status: number; body: unknown };

const root = () => PageElement.located(By.css('casl-playground')).describedAs('the playground');
const element = (selector: string, description: string) =>
  PageElement.located(By.css(selector)).of(root()).describedAs(description);
const button = (name: string) =>
  PageElement.located(By.role('button', { name, exact: true })).of(root()).describedAs(`${name} button`);
const dialog = (name: string) =>
  PageElement.located(By.role('dialog', { name, exact: true })).of(root()).describedAs(`${name} dialog`);
const inDialog = (name: string, selector: string, description: string) =>
  PageElement.located(By.css(selector)).of(dialog(name)).describedAs(description);
const dialogButton = (dialogName: string, name: string) =>
  PageElement.located(By.role('button', { name, exact: true })).of(dialog(dialogName)).describedAs(`${name} in ${dialogName}`);
const scenarioSelect = () => element('casl-authorization select[aria-label="Scenario"]', 'authorization scenario');
const projectRows = () => PageElements.located(By.css('.project-row')).of(root()).describedAs('project rows');
const projectRow = (name: string) => projectRows()
  .where(Text.of(PageElement.located(By.css('.project-name'))), includes(name))
  .first().describedAs(`${name} project row`);
const projectButton = (name: string, action: string) =>
  PageElement.located(By.role('button', { name: action })).of(projectRow(name)).describedAs(`${action} for ${name}`);
const workspaceNav = () => element('.workspace-links', 'workspace navigation');
const workspaceButton = (name: string) =>
  PageElements.located(By.css('button')).of(workspaceNav())
    .where(Text.of(PageElement.located(By.css('.workspace-link-name'))), equals(name))
    .first().describedAs(`${name} workspace`);
const requestRows = () => PageElements.located(By.css('.request-row')).of(root()).describedAs('captured requests');
const requestRow = (method: string, path: string, status?: number) => {
  let rows = requestRows().where(Text, includes(method)).where(Text, includes(path));
  if (status !== undefined) rows = rows.where(Text, includes(String(status)));
  return rows.first().describedAs(`${method} ${path} ${status ?? ''} request`);
};
const userSelect = () => element('select[aria-label="Current user"]', 'current user');
const composerField = (field: string) => inDialog('Compose request', `[name="${field}"]`, `${field} in request composer`);

export function open(path = '/') {
  return Task.where(the`#actor opens the playground at ${path}`,
    Navigate.to(path),
    Wait.until(element('.runtime[data-state="ready"]', 'active Service Worker'), isPresent()),
    Wait.until(projectRow('Atlas API'), isPresent()),
  );
}

export function scenario(name: string) {
  const option = PageElements.located(By.css('option')).of(scenarioSelect()).where(Text, equals(name)).first();
  return Task.where(the`#actor chooses the ${name} scenario`,
    Select.value(Attribute.called('value').of(option)).from(scenarioSelect()),
    Wait.until(Attribute.called('scenario').of(root()), equals(Attribute.called('value').of(option))),
    Wait.until(element('.project-list-state[role="status"]', 'loading projects'), not(isPresent())),
  );
}

export function actAs(name: string) {
  const option = PageElements.located(By.css('option')).of(userSelect()).where(Text, includes(name)).first();
  return Task.where(the`#actor acts as ${name}`,
    Select.value(Attribute.called('value').of(option)).from(userSelect()),
    Wait.until(element('.project-list-state[role="status"]', 'loading projects'), not(isPresent())),
  );
}

export function workspace(name: string) {
  return Task.where(the`#actor opens ${name} workspace`,
    Click.on(workspaceButton(name)),
    Wait.until(Attribute.called('aria-current').of(workspaceButton(name)), equals('true')),
    Wait.until(element('.project-list-state[role="status"]', 'loading projects'), not(isPresent())),
  );
}

export function projectCount(name: string) { return projectRows().where(Text.of(PageElement.located(By.css('.project-name'))), equals(name)).count().describedAs(`number of ${name} projects`); }

export function projectStatus(name: string) { return Attribute.called('data-status').of(PageElement.located(By.css('.project-status')).of(projectRow(name))).describedAs(`${name} status`); }

export function projectWorkspace(name: string) { return Text.of(PageElement.located(By.css('.project-workspace')).of(projectRow(name))).trim().describedAs(`${name} workspace label`); }

export function editIsEnabled(name: string) { return projectButton(name, 'Edit project'); }

export function deleteIsEnabled(name: string) { return projectButton(name, 'Delete project'); }

export function editProject(name: string, status: string) {
  return Task.where(the`#actor changes ${name} status to ${status}`,
    Click.on(projectButton(name, 'Edit project')),
    Select.value(status).from(inDialog('Edit project', 'select[name="status"]', 'project status')),
    Click.on(dialogButton('Edit project', 'Save')),
    Wait.until(dialog('Edit project'), not(isPresent())),
    Wait.until(projectStatus(name), equals(status)),
  );
}

export function compose(request: ApiRequest) {
  const actions = [
    Click.on(button('Compose request')),
    ...(request.identity ? [Select.value(request.identity).from(composerField('identity'))] : []),
    Select.value(request.method ?? 'GET').from(composerField('method')),
    Enter.theValue(request.path).into(composerField('path')),
    ...(request.body === undefined ? [] : [Enter.theValue(JSON.stringify(request.body)).into(composerField('body'))]),
    Click.on(dialogButton('Compose request', 'Send request')),
    Wait.until(dialog('Compose request'), not(isPresent())),
    Wait.until(requestRow(request.method ?? 'GET', request.path), isPresent()),
  ];
  return Task.where(the`#actor sends ${request.method ?? 'GET'} ${request.path} as ${request.identity ?? 'the current user'}`, ...actions);
}

export function requestCount(method: string, path: string, status?: number) {
  let rows = requestRows().where(Text, includes(method)).where(Text, includes(path));
  if (status !== undefined) rows = rows.where(Text, includes(String(status)));
  return rows.count().describedAs(`${method} ${path} ${status ?? ''} request count`);
}

export function selectRequest(method: string, path: string, status?: number) { return Task.where(the`#actor inspects ${method} ${path}`, Click.on(requestRow(method, path, status))); }

export function trace() { return Text.of(element('.execution-trace', 'request execution trace')).describedAs('request execution trace'); }

export function currentUser() { return Selected.valueOf(userSelect()).describedAs('current user'); }

export function userChoices() { return PageElements.located(By.css('option')).of(userSelect()).eachMappedTo(Text).describedAs('current user choices'); }

export function userId(name: string) { return Attribute.called('value').of(PageElements.located(By.css('option')).of(userSelect()).where(Text, includes(name)).first()).describedAs(`${name} user ID`); }

export function workspaceNames() {
  return Question.about('workspace names', async actor => {
    const page = await nativePage(actor as Actor);
    // Read the whole list at once because it can shrink during deletion.
    return page.locator('casl-playground').locator('.workspace-links .workspace-link-name').allInnerTexts();
  });
}

export function workspaceIsSelected(name: string) { return Attribute.called('aria-current').of(workspaceButton(name)).describedAs(`${name} workspace selection`); }

export function selectedScenario(name: string) {
  return Question.about(`${name} scenario selection`, async actor => {
    const page = await nativePage(actor as Actor);
    const selected = await page.locator('casl-playground').locator('select[aria-label="Scenario"] option:checked').innerText();
    return String(selected === name);
  });
}

export function abilitySource() { return Question.about('applied ability source', async actor => {
  const page = await nativePage(actor as Actor);
  return page.locator('casl-playground casl-ability-editor').evaluate(element => (element as HTMLElement & { applied: string }).applied);
}); }

export function abilityHighlight() { return element('casl-ability-editor .monaco-editor', 'ability editor'); }

export function abilityError() { return Text.of(element('.authorize .policy-feedback[role="alert"]', 'ability editor error')).describedAs('ability editor error'); }

export function abilityDraft() { return Question.about('ability editor source', async actor => {
  const page = await nativePage(actor as Actor);
  return page.locator('casl-playground casl-ability-editor').evaluate(element => (element as HTMLElement & { value: string }).value);
}); }

export function abilitySaveButton() { return button('Save & apply'); }

export function application() { return element('.application', 'Application view'); }

export function authorization() { return element('.authorize', 'Authorization view'); }

export function inspector() { return element('.network', 'Request inspector'); }

export function areaIsActive(name: 'Application' | 'Authorization' | 'Inspector') { return Attribute.called('data-active').of(element(name === 'Application' ? '.application' : name === 'Authorization' ? '.authorize' : '.network', `${name} view`)).describedAs(`${name} area activation`); }

export function resourceAttributes() { return Text.of(PageElements.located(By.css('.authorize .code-details summary')).of(root()).where(Text, includes('Resource attributes')).first()).describedAs('selected resource attributes'); }

export function requestBody() { return Text.of(element('.request-content', 'request details')).describedAs('request details'); }

export function composerValue(field: string) { return Value.of(composerField(field)).describedAs(`${field} in request composer`); }

export function composerSelection(field: string) { return Selected.valueOf(composerField(field)).describedAs(`${field} in request composer`); }

export function emptyProjects() { return element('.project-list-state', 'no projects visible'); }

export function feedback() { return Text.of(element('.policy-feedback[role="status"]', 'ability feedback')).describedAs('ability feedback'); }

export function click(name: string) { return Task.where(the`#actor clicks ${name}`, Click.on(button(name))); }

export function clickDialog(dialogName: string, name: string) { return Task.where(the`#actor clicks ${name}`, Click.on(dialogButton(dialogName, name))); }

export function fillDialog(dialogName: string, field: string, value: string) { return Task.where(the`#actor enters ${value} in ${field}`, Enter.theValue(value).into(inDialog(dialogName, `[name="${field}"]`, field))); }

export function selectDialog(dialogName: string, field: string, value: Answerable<string>) { return Task.where(the`#actor selects ${value} for ${field}`, Select.value(value).from(inDialog(dialogName, `[name="${field}"]`, field))); }

export function dialogField(dialogName: string, field: string) { return inDialog(dialogName, `[name="${field}"]`, `${field} field`); }

export function dialogIsPresent(name: string) { return dialog(name); }

export function dialogText(name: string) { return Text.of(dialog(name)).describedAs(`${name} dialog text`); }

export function clickProject(name: string, action: string) { return Task.where(the`#actor chooses ${action} for ${name}`, Click.on(projectButton(name, action))); }

export function clickProjectName(name: string) { return Task.where(the`#actor inspects ${name}`, Click.on(projectButton(name, name))); }

export function selectArea(name: 'Application' | 'Authorization' | 'Inspector') { return Task.where(the`#actor opens ${name}`, Click.on(PageElement.located(By.role('button', { name, exact: true })).of(element('.mobile-tabs', 'playground area'))), Wait.until(areaIsActive(name), equals('true'))); }

export function selectTheme(name: string) { return Task.where(the`#actor selects ${name} theme`, Select.value(name).from(element('select[aria-label="Theme"]', 'theme'))); }

export function replay() { return Task.where(the`#actor replays the selected request`, Click.on(button('Replay')), Wait.until(dialog('Compose request'), isPresent())); }

export function requestDetails() { return Task.where(the`#actor opens the request headers and body`, Click.on(button('Headers & body'))); }

export function clearRequests() { return Task.where(the`#actor clears request history`, Click.on(button('Clear')), Wait.until(requestRows().count(), equals(0))); }

export function resetScenario() { return Task.where(the`#actor resets the scenario`, Click.on(button('Reset scenario')), Click.on(dialogButton('Reset scenario?', 'Confirm reset')), Wait.until(dialog('Reset scenario?'), not(isPresent()))); }

export function resetSession() { return Task.where(the`#actor resets the session`, Click.on(button('Reset session')), Click.on(dialogButton('Reset session?', 'Confirm reset')), Wait.until(dialog('Reset session?'), not(isPresent()))); }

export function restoreAbility() { return Task.where(the`#actor restores default permissions`, Click.on(button('Restore default')), Click.on(dialogButton('Restore default ability?', 'Restore default')), Wait.until(dialog('Restore default ability?'), not(isPresent()))); }

export function saveAbility(transform: (source: string) => string) {
  return Task.where(the`#actor edits and applies the ability`,
    Interaction.where(the`#actor changes the inline ability`, async actor => {
      const page = await nativePage(actor as Actor);
      const source = await actor.answer(abilityDraft());
      await page.locator('casl-playground casl-ability-editor').evaluate((element, next) => {
        const editor = element as HTMLElement & { value: string };
        editor.value = next;
        editor.dispatchEvent(new CustomEvent('ability-input', { detail: next, bubbles: true }));
      }, transform(source));
    }),
    Click.on(abilitySaveButton()),
    Wait.until(abilitySaveButton(), not(isPresent())),
  );
}

export function attemptAbility(transform: (source: string) => string) {
  return Task.where(the`#actor tries to apply an invalid ability`,
    Interaction.where(the`#actor changes the inline ability`, async actor => {
      const page = await nativePage(actor as Actor);
      const source = await actor.answer(abilityDraft());
      await page.locator('casl-playground casl-ability-editor').evaluate((element, next) => {
        const editor = element as HTMLElement & { value: string };
        editor.value = next;
        editor.dispatchEvent(new CustomEvent('ability-input', { detail: next, bubbles: true }));
      }, transform(source));
    }),
    Click.on(abilitySaveButton()),
    Wait.until(element('.authorize .policy-feedback[role="alert"]', 'ability editor error'), isPresent()),
  );
}

export function reload() { return Task.where(the`#actor reloads the playground`, Navigate.reloadPage(), Wait.until(serviceWorkerReady(), isPresent()), Wait.until(projectRow('Atlas API'), isPresent())); }

export function createWorkspace(name: string) { return Task.where(the`#actor creates ${name} workspace`, Click.on(button('New workspace')), Enter.theValue(name).into(inDialog('New workspace', 'input[name="name"]', 'workspace name')), Click.on(dialogButton('New workspace', 'Save')), Wait.until(dialog('New workspace'), not(isPresent())), Wait.until(workspaceNames(), contain(name))); }

export function createProject(name: string, workspace: string) { return Task.where(the`#actor creates ${name} in ${workspace}`, Click.on(button('New project')), Enter.theValue(name).into(inDialog('New project', 'input[name="name"]', 'project name')), Select.option(workspace).from(inDialog('New project', 'select[name="workspace"]', 'workspace')), Click.on(dialogButton('New project', 'Save')), Wait.until(dialog('New project'), not(isPresent())), Wait.until(projectCount(name), equals(1))); }

export function addUser(name: string) { return Task.where(the`#actor adds ${name}`, Click.on(button('Add user')), Enter.theValue(name).into(inDialog('Add user', 'input[name="name"]', 'user name')), Click.on(dialogButton('Add user', 'Add user')), Wait.until(dialog('Add user'), not(isPresent())), Wait.until(userChoices().as(choices => choices.some(choice => choice.includes(name))), equals(true))); }

export function completeNewUser(name: string) {
  return Task.where(the`#actor saves new user ${name}`,
    Enter.theValue(name).into(inDialog('Add user', 'input[name="name"]', 'user name')),
    Click.on(dialogButton('Add user', 'Add user')),
    Wait.until(dialog('Add user'), not(isPresent())),
    Wait.until(userChoices().as(choices => choices.some(choice => choice.includes(name))), equals(true)),
  );
}

export function renameWorkspace(name: string) { return Task.where(the`#actor renames the workspace ${name}`, Click.on(button('Settings')), Enter.theValue(name).into(inDialog('Edit workspace', 'input[name="name"]', 'workspace name')), Click.on(dialogButton('Edit workspace', 'Save')), Wait.until(dialog('Edit workspace'), not(isPresent())), Wait.until(workspaceNames(), contain(name))); }

export function deleteWorkspace(name: string) { return Task.where(the`#actor deletes ${name} workspace`, Click.on(button('Delete workspace')), Click.on(dialogButton(`Delete ${name}?`, 'Confirm delete')), Wait.until(workspaceNames().as(names => names.includes(name)), equals(false))); }

export function setComposer(field: string, value: string) { return Task.where(the`#actor changes ${field} in the composer`, Enter.theValue(value).into(composerField(field))); }

export function selectComposer(field: string, value: string) { return Task.where(the`#actor chooses ${value} in the composer`, Select.value(value).from(composerField(field))); }

export function sendComposed() { return Task.where(the`#actor sends the composed request`, Click.on(dialogButton('Compose request', 'Send request')), Wait.until(dialog('Compose request'), not(isPresent()))); }

export function cancelComposed() { return Task.where(the`#actor closes the composer`, Click.on(dialogButton('Compose request', 'Cancel')), Wait.until(dialog('Compose request'), not(isPresent()))); }

export function editAbilitySource(source: string) { return Interaction.where(the`#actor changes the ability source`, async actor => {
  const page = await nativePage(actor as Actor);
  await page.locator('casl-playground casl-ability-editor').evaluate((element, next) => {
    const editor = element as HTMLElement & { value: string };
    editor.value = next;
    editor.dispatchEvent(new CustomEvent('ability-input', { detail: next, bubbles: true }));
  }, source);
}); }

export function selectedTraceRule() { return Task.where(the`#actor opens the matching rule`, Click.on(PageElements.located(By.css('.execution-trace summary')).of(root()).where(Text, equals('Matching rule and rule order')).first())); }

export function mode() { return Attribute.called('mode').of(root()).describedAs('playground mode'); }

export function theme() { return Attribute.called('theme').of(root()).describedAs('playground theme'); }

export function serviceWorkerReady() { return element('.runtime[data-state="ready"]', 'active Service Worker'); }

export function sendApi(request: ApiRequest, body: Answerable<unknown> = request.body) {
  return Task.where(the`#actor sends ${request.method ?? 'GET'} ${request.path} through the API`,
    ExecuteScript.async(function(input: ApiRequest, payload: unknown, done: (result: ApiResult) => void) {
      const host = document.querySelector('casl-playground') as HTMLElement & { session?: string; scenario: string; identity: string; apiBase: string };
      const headers = new Headers({
        'x-playground-session': host.session ?? '',
        'x-playground-scenario': input.scenario ?? host.scenario,
        'x-playground-identity': input.identity ?? host.identity,
      });
      if (payload !== undefined) headers.set('content-type', 'application/json');
      fetch(`${host.apiBase}${input.path}`, { method: input.method ?? 'GET', headers, body: payload === undefined ? undefined : JSON.stringify(payload) })
        .then(async response => {
          const text = await response.text();
          done({ status: response.status, body: text ? JSON.parse(text) : null });
        });
    }).withArguments(request, body),
  );
}

export const lastApiStatus = () => LastScriptExecution.result<ApiResult>().as(result => result.status).describedAs('API response status');
export const lastApiBody = () => LastScriptExecution.result<ApiResult>().as(result => result.body).describedAs('API response body');

export function createWorkspacesConcurrently(names: string[]) {
  return Task.where(the`#actor creates workspaces ${names.join(', ')} concurrently`,
    ExecuteScript.async(function(requestedNames: string[], done: (statuses: number[]) => void) {
      const host = document.querySelector('casl-playground') as HTMLElement & { session?: string; scenario: string; identity: string; apiBase: string };
      Promise.all(requestedNames.map(async name => {
        const response = await fetch(`${host.apiBase}/workspaces`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-playground-session': host.session ?? '',
            'x-playground-scenario': host.scenario,
            'x-playground-identity': host.identity,
          },
          body: JSON.stringify({ name }),
        });
        return response.status;
      })).then(done);
    }).withArguments(names),
  );
}

export const concurrentStatuses = () => LastScriptExecution.result<number[]>().describedAs('concurrent workspace creation statuses');

export function newUserNameHasFocus() {
  return Question.about('new user name field has focus', async actor => {
    const page = await nativePage(actor as Actor);
    return page.evaluate(() => document.querySelector('casl-playground')?.shadowRoot?.activeElement?.getAttribute('name') === 'name');
  });
}

export function stopServiceWorker() {
  return Interaction.where(the`#actor stops the Service Worker`, async actor => {
    const page = await nativePage(actor as Actor);
    const session = await page.context().newCDPSession(page);
    await session.send('ServiceWorker.enable');
    await session.send('ServiceWorker.stopAllWorkers');
  });
}

export function downloadDatabase() {
  return Interaction.where(the`#actor downloads the scenario database`, async actor => {
    const page = await nativePage(actor as Actor);
    const download = page.waitForEvent('download');
    await page.locator('casl-playground').getByRole('button', { name: 'Download SQLite' }).click();
    const filename = (await download).suggestedFilename();
    if (!filename.endsWith('.sqlite')) throw new Error(`Unexpected database download: ${filename}`);
  });
}

export async function nativePage(actor: Actor): Promise<Page> {
  const page = await BrowseTheWebWithPlaywright.as(actor).currentPage();
  return (page as PlaywrightPage).nativePage();
}

