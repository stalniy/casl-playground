import { Interaction, Question, Task, Wait, the, type Actor } from '@serenity-js/core';
import { equals, isPresent } from '@serenity-js/assertions';
import { Attribute, By, Click, ExecuteScript, PageElement, PageElements, Select, Selected, Text, isVisible } from '@serenity-js/web';
import { nativePage } from './view';

export function embeddedView(session: string) {
  const root = () => PageElement.located(By.css(`casl-playground[session="${session}"]`)).describedAs(`${session} playground`);
  const control = (name: string) => PageElement.located(By.role('button', { name, exact: true })).of(root()).describedAs(`${name} in ${session}`);
  const projectRows = () => PageElements.located(By.css('.project-row')).of(root());
  const project = (name: string) => projectRows().where(Text.of(PageElement.located(By.css('.project-name'))), equals(name)).first();
  return {
    ready() { return PageElement.located(By.css('.runtime[data-state="ready"]')).of(root()).describedAs(`${session} active worker`); },
    mode() { return Attribute.called('mode').of(root()).describedAs(`${session} mode`); },
    theme() { return Attribute.called('theme').of(root()).describedAs(`${session} theme`); },
    projectCount(name: string) { return projectRows().where(Text.of(PageElement.located(By.css('.project-name'))), equals(name)).count().describedAs(`${name} count in ${session}`); },
    projectStatus(name: string) { return Attribute.called('data-status').of(PageElement.located(By.css('.project-status')).of(project(name))).describedAs(`${name} status in ${session}`); },
    currentUser() { return Selected.valueOf(PageElement.located(By.css('select[aria-label="Current user"]')).of(root())).describedAs(`${session} current user`); },
    actAs(userId: string) { return Task.where(the`#actor selects ${userId} in ${session}`, Select.value(userId).from(PageElement.located(By.css('select[aria-label="Current user"]')).of(root())), Wait.until(this.currentUser(), equals(userId))); },
    scenario(name: string) { return Task.where(the`#actor selects ${name} in ${session}`, Select.option(name).from(PageElement.located(By.css('casl-authorization select[aria-label="Scenario"]')).of(root())), Wait.until(Attribute.called('scenario').of(root()), equals(name.toLowerCase()))); },
    selectTheme(name: string) { return Task.where(the`#actor selects ${name} theme in ${session}`, Select.value(name).from(PageElement.located(By.css('select[aria-label="Theme"]')).of(root()))); },
    editProject(name: string, status: string) {
      const dialog = PageElement.located(By.role('dialog', { name: 'Edit project' })).of(root());
      return Task.where(the`#actor changes ${name} in ${session} to ${status}`,
        Click.on(PageElement.located(By.role('button', { name: 'Edit project' })).of(project(name))),
        Select.value(status).from(PageElement.located(By.css('select[name="status"]')).of(dialog)),
        Click.on(PageElement.located(By.role('button', { name: 'Save' })).of(dialog)),
        Wait.until(this.projectStatus(name), equals(status)),
      );
    },
    error() { return Text.of(PageElement.located(By.role('alert')).of(root())).describedAs(`${session} runtime error`); },
    authorization() { return Task.where(the`#actor opens Authorization in ${session}`, Click.on(control('Authorization')), Wait.until(PageElement.located(By.css('.authorize')).of(root()), isVisible())); },
    application() { return Task.where(the`#actor opens Application in ${session}`, Click.on(control('Application')), Wait.until(PageElement.located(By.css('.application')).of(root()), isVisible())); },
    authorizationSource() { return Question.about(`${session} permission definition`, async actor => {
      const page = await nativePage(actor as Actor);
      return page.locator(`casl-playground[session="${session}"] casl-ability-editor`)
        .evaluate(element => (element as HTMLElement & { applied: string }).applied);
    }); },
    downloadReady() { return Wait.until(this.ready(), isPresent()); },
  };
}

export function addEmbeddedPlayground(session: string, attributes: Record<string, string>) {
  return Interaction.where(the`#actor embeds playground ${session}`, async actor => {
    const page = await nativePage(actor as Actor);
    await page.evaluate(({ session, attributes }) => {
      const element = document.createElement('casl-playground');
      element.setAttribute('session', session);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      document.body.append(element);
    }, { session, attributes });
  });
}

export function moveEmbeddedPlayground(session: string) {
  return Interaction.where(the`#actor moves embedded playground ${session}`, async actor => {
    const page = await nativePage(actor as Actor);
    await page.evaluate(session => document.body.append(document.querySelector(`casl-playground[session="${session}"]`)!), session);
  });
}

export function removeEmbeddedPlayground(session: string) {
  return Interaction.where(the`#actor removes embedded playground ${session}`, async actor => {
    const page = await nativePage(actor as Actor);
    await page.evaluate(session => document.querySelector(`casl-playground[session="${session}"]`)?.remove(), session);
  });
}

export function registerHostWorker() {
  return Interaction.where(the`#actor registers the host Service Worker`, async actor => {
    const page = await nativePage(actor as Actor);
    await page.evaluate(async () => navigator.serviceWorker.register('/host/host-sw.js', { scope: '/host/', type: 'module' }));
  });
}

export function loadPlaygroundScript() {
  return Interaction.where(the`#actor loads the embedded playground`, async actor => {
    const page = await nativePage(actor as Actor);
    await page.addScriptTag({ type: 'module', url: '/casl-playground.js' });
  });
}

export function hostWorkerController() {
  return Question.about('host Service Worker controller', async actor => {
    const page = await nativePage(actor as Actor);
    return page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '');
  });
}

export function workerScope() {
  return Question.about('Service Worker registration scope', async actor => {
    const page = await nativePage(actor as Actor);
    return page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope ?? '');
  });
}

export function setNarrowViewport() {
  return Interaction.where(the`#actor uses a narrow viewport`, async actor => {
    const page = await nativePage(actor as Actor);
    await page.setViewportSize({ width: 390, height: 844 });
  });
}

export function fetchHostPath(path: string) {
  return Task.where(the`#actor requests ${path} from the host`,
    ExecuteScript.async(function(url: string, done: (result: { status: number; body: string }) => void) {
      fetch(url).then(async response => done({ status: response.status, body: await response.text() }));
    }).withArguments(path),
  );
}
