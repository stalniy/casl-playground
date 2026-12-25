import { html } from "lit";

export type Theme = "auto" | "light" | "dark";
export type RuntimeState = "starting" | "ready" | "error";

export function tools(
  ready: boolean,
  reset: () => void,
  download: () => void,
) {
  return html`
    <footer class="tools">
      <small>Browser-local simulation · PGlite · IndexedDB</small>
      <div class="group">
        <button class="btn" aria-haspopup="dialog" ?disabled=${!ready} @click=${reset}>
          Reset session
        </button>
        <button class="btn" ?disabled=${!ready} @click=${download}>Download SQL</button>
      </div>
    </footer>
  `;
}
