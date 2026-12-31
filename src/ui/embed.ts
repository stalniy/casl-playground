const directory = new URL(".", location.href);
const demo = document.querySelector("casl-playground")!;
const worker = import.meta.env.DEV
  ? "/src/ui/serviceWorker/worker.ts"
  : new URL("casl-worker.js", directory).pathname;
demo.setAttribute("worker-url", worker);
demo.setAttribute("worker-scope", directory.pathname);
demo.setAttribute("api-base", directory.pathname + "api/casl-playground");
import("./casl-playground.ts");
