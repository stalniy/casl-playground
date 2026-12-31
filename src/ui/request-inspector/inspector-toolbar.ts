import { html } from "lit";
import { docsLink } from "../shared/docs-link.ts";

interface InspectorToolbarView {
  hasTraces: boolean;
  ready: boolean;
  clear: () => void;
  compose: () => void;
}

export function inspectorToolbar(view: InspectorToolbarView) {
  return html`
    <div class="panel-head">
      <h2 id="inspector-heading"><span aria-hidden="true">≋</span> Request inspector</h2>
      <div class="group">
        ${docsLink("advanced/debugging-testing/#debugging", "Debug authorization")}
        <button class="btn" @click=${view.clear} ?disabled=${!view.hasTraces}>Clear</button>
        <button
          class="btn primary"
          aria-haspopup="dialog"
          ?disabled=${!view.ready}
          @click=${view.compose}
        >Compose request</button>
      </div>
    </div>`;
}
