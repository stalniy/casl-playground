import type { CaslPlayground } from "./casl-playground";
import { findScenario } from "../app/scenarios";

const element = document.querySelector<CaslPlayground>("casl-playground")!;
const startup = document.querySelector<HTMLElement>(".startup")!;
const startupListeners = new AbortController();
const finishStartup = () => {
  startupListeners.abort();
  element.inert = false;
  startup.inert = true;
  startup.dataset.complete = "";
};
for (const event of ["casl-ready", "casl-runtime-error"]) {
  element.addEventListener(event, finishStartup, { signal: startupListeners.signal });
}

const base = new URL(".", location.href);
const worker = import.meta.env.DEV
  ? "/src/ui/serviceWorker/worker.ts"
  : new URL("casl-worker.js", base).pathname;
element.setAttribute("worker-url", worker);
element.setAttribute("worker-scope", base.pathname);
element.setAttribute("api-base", `${base.pathname}api/casl-playground`);
const sessionKey = `casl-playground-session:${base.pathname}`;
try {
  const session = localStorage.getItem(sessionKey);
  if (session) element.setAttribute("session", session);
}
catch (error) {
  console.warn("Could not read the active playground session", error);
}
element.addEventListener("casl-session-change", (event) => {
  const { session } = (event as CustomEvent<{ session: string }>).detail;
  try {
    localStorage.setItem(sessionKey, session);
  }
  catch (error) {
    console.warn("Could not remember the active playground session", error);
  }
});
const locationScenario = () =>
  findScenario(new URL(location.href).searchParams.get("scenario") ?? "")?.id ?? "abac";
element.setAttribute("scenario", locationScenario());
element.addEventListener("casl-scenario-change", (event) => {
  const { scenario } = (event as CustomEvent<{ scenario: string }>).detail;
  if (scenario === locationScenario()) return;
  const url = new URL(location.href);
  url.searchParams.set("scenario", scenario);
  if (url.href !== location.href) history.pushState(null, "", url);
});
window.addEventListener("popstate", () => {
  element.scenario = locationScenario();
});
void import("./casl-playground").catch(() => {
  startup.querySelector(".startup__status")!.textContent = "The playground could not load.";
  startup.querySelector<HTMLElement>(".startup__track")!.hidden = true;
  startup.querySelector<HTMLElement>(".startup__retry")!.hidden = false;
});
