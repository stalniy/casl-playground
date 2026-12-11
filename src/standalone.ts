import type { CaslPlayground } from "./components/casl-playground";
import { findScenario } from "./scenarios";

const element = document.querySelector<CaslPlayground>("casl-playground")!;
const base = new URL(".", location.href);
const worker = import.meta.env.DEV
  ? "/src/runtime/worker.ts"
  : new URL("casl-worker.js", base).pathname;
element.setAttribute("worker-url", worker);
element.setAttribute("worker-scope", base.pathname);
element.setAttribute("api-base", `${base.pathname}api/casl-playground`);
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
void import("./components/casl-playground");
