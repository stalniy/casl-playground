import { Interaction, Task } from "@serenity-js/core";
import { By, Click, PageElement, Text } from "@serenity-js/web";
import { elementState, nativePage } from "./browser.ts";

const screen = () => PageElement.located(By.css(".startup")).describedAs("startup screen");
const root = () => PageElement.located(By.css("casl-playground"));

export const startup = {
  screen,
  status: () => Text.of(screen().element(By.role("status"))),
  playgroundInert: () => elementState("playground is inert", root(), element => element.inert),
  resetAction: () => root().element(By.role("button", { name: "Reset session" })),
  reloadAction: () => screen().element(By.role("link", { name: "Reload playground" })),
  runtimeError: (message: string) => root().element(By.cssContainingText("[role=alert]", message)),
  retry: () => Task.where(
    "#actor retries starting the playground",
    Click.on(root().element(By.role("button", { name: "Retry", exact: true }))),
  ),
};

export const delayStartup = () => {
  let releaseModule!: () => void;
  const moduleGate = new Promise<void>((resolve) => {
    releaseModule = resolve;
  });

  return {
    open: () => Interaction.where("#actor opens the playground with its startup module delayed", async (actor) => {
      const page = await nativePage(actor);
      await page.route("**/index.js", async (route) => {
        await moduleGate;
        await route.continue();
      });
      await page.goto("/", { waitUntil: "commit" });
    }),
    release: () => Interaction.where("#actor allows the startup module to load", async () => {
      releaseModule();
    }),
  };
};

export const failNextServiceWorkerRegistration = () => Interaction.where(
  "#actor experiences a service worker registration failure",
  async (actor) => {
    await (await nativePage(actor)).addInitScript(() => {
      const workers = navigator.serviceWorker;
      const register = workers.register;
      workers.register = async () => {
        workers.register = register;
        throw new Error("Service Worker registration failed");
      };
    });
  },
);
