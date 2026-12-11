import { includes } from "@serenity-js/assertions";
import { Interaction, Task, Wait } from "@serenity-js/core";
import { ExecuteScript, Navigate } from "@serenity-js/web";
import { browserState, nativePage } from "./browser";

export const addIndependentPlayground = () =>
  Task.where(
    "#actor embeds another playground with an independent session and theme",
    ExecuteScript.sync(() => {
      const second = document.createElement("casl-playground");
      const attributes = {
        "session": "second-embed",
        "mode": "compact",
        "scenario": "abac",
        "identity": "noah",
        "theme": "dark",
        "worker-url": "/casl-worker.js",
        "worker-scope": "/",
        "api-base": "/api/casl-playground",
      };
      for (const [name, value] of Object.entries(attributes)) second.setAttribute(name, value);
      document.body.append(second);
    }),
  );

export const moveFirstPlayground = () =>
  Task.where(
    "#actor moves the first embedded playground in the host document",
    ExecuteScript.sync(() => document.body.append(
      document.querySelector("casl-playground[session=\"embed-example\"]")!,
    )),
  );

export const hostWorker = () => browserState("controlling service worker", () => navigator.serviceWorker.controller?.scriptURL ?? "");

export const embedWithHostWorker = () => Task.where(
  "#actor embeds the playground using a host worker",
  Navigate.to("/host/"),
  ExecuteScript.sync(async () => {
    await navigator.serviceWorker.register("/host/host-sw.js", { scope: "/host/", type: "module" });
  }),
  Navigate.reloadPage(),
  Wait.until(hostWorker(), includes("/host/host-sw.js")),
  Interaction.where("#actor loads the playground component in the host", async (actor) => {
    await (await nativePage(actor)).addScriptTag({ type: "module", url: "/casl-playground.js" });
  }),
  ExecuteScript.sync(() => {
    const app = document.createElement("casl-playground");
    app.setAttribute("session", "host-managed");
    app.setAttribute("api-base", "/host/api");
    document.body.append(app);
  }),
);

export const hostRouteResponse = () => browserState("host-owned route response", async () => (await fetch("/host/host-owned")).text());

export const hostHealthResponse = () => browserState("playground health through the host worker", async () => (await fetch("/host/api/health")).text());
