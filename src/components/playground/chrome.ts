import { html } from "lit";

export type Theme = "auto" | "light" | "dark";
export type RuntimeState = "starting" | "ready" | "error";
export type ResetOperation = "reset" | "reset-all";

export function tools(
  ready: boolean,
  reset: (operation: ResetOperation) => void,
  download: () => void,
) {
  return html`<footer class="tools">
      <small>Browser-local simulation · PGlite · IndexedDB</small>
      <div class="group">
        <button aria-haspopup="dialog" ?disabled=${!ready} @click=${() => reset("reset")}>
          Reset scenario
        </button>
        <button aria-haspopup="dialog" ?disabled=${!ready} @click=${() => reset("reset-all")}>
          Reset session
        </button>
        <button ?disabled=${!ready} @click=${download}>Download SQL</button>
      </div>
    </footer>`;
}
