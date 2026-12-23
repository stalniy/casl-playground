import { Interaction, Question, type Answerable, type AnswersQuestions, type UsesAbilities } from "@serenity-js/core";
import { PlaywrightPage } from "@serenity-js/playwright";
import { BrowseTheWeb, ModalDialog, type PageElement } from "@serenity-js/web";

export const nativePage = async (actor: AnswersQuestions & UsesAbilities) =>
  (await actor.answer(PlaywrightPage.current())).nativePage();

export const browserState = <T>(description: string, script: () => T) =>
  Question.about(description, async actor =>
    (await BrowseTheWeb.as(actor).currentPage()).executeScript(script));

export const pageDefinesHarden = () =>
  browserState("the page defines harden", () => "harden" in globalThis);

export const pageObjectPrototypeIsFrozen = () =>
  browserState("the page Object prototype is frozen", () => Object.isFrozen(Object.prototype));

export const elementState = <T>(
  description: string,
  element: Answerable<PageElement>,
  script: (element: HTMLElement) => T,
) => Question.about(description, async actor =>
  (await BrowseTheWeb.as(actor).currentPage()).executeScript(
    script as (element: unknown) => T,
    await actor.answer(element),
  ));

export const exposeMonaco = () =>
  Interaction.where("#actor enables editor diagnostics before loading the playground", async (actor) => {
    await (await nativePage(actor)).addInitScript(() => {
      (globalThis as typeof globalThis & { MonacoEnvironment: { globalAPI: boolean } })
        .MonacoEnvironment = { globalAPI: true };
    });
  });

export const answerNextConfirmation = (accept: boolean) =>
  accept ? ModalDialog.acceptNext() : ModalDialog.dismissNext();

export const blockAsset = (pattern: string) =>
  Interaction.where(`#actor experiences a loading failure for ${pattern}`, async (actor) => {
    await (await nativePage(actor)).route(pattern, route => route.abort());
  });

export const restoreAsset = (pattern: string) =>
  Interaction.where(`#actor restores loading for ${pattern}`, async (actor) => {
    await (await nativePage(actor)).unroute(pattern);
  });

export const stopServiceWorker = () =>
  Interaction.where("#actor stops the service worker", async (actor) => {
    const page = await nativePage(actor);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("ServiceWorker.enable");
      await cdp.send("ServiceWorker.stopAllWorkers");
    }
    finally {
      await cdp.detach();
    }
  });
