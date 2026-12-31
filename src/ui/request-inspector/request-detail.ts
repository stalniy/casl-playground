import { html } from "lit";
import { keyed } from "lit/directives/keyed.js";
import type { HttpTrace } from "../../app/protocol.ts";
import "../shared/tabs.ts";
import { executionTimeline, statusPill } from "./execution-timeline.ts";
import { headersAndBody } from "./payload.ts";

const details = ["Trace", "Headers & body"] as const;
type DetailTab = typeof details[number];

interface RequestDetailView {
  selected?: HttpTrace;
  ready: boolean;
  replay: (trace: HttpTrace) => void;
  selectDetail: (detail: DetailTab) => void;
}

export class RequestDetail {
  #detail: DetailTab = "Trace";

  constructor(private readonly update: () => void) {}

  reset() {
    this.#detail = "Trace";
  }

  render(view: RequestDetailView) {
    const { selected } = view;
    const replay = () => {
      if (selected) view.replay(selected);
    };
    const selectDetail = (event: CustomEvent<DetailTab>) => {
      if (this.#detail !== event.detail) {
        this.#detail = event.detail;
        this.update();
      }
      view.selectDetail(event.detail);
    };
    return html`
      <div class="request-detail">
        ${selected
          ? html`
            <div class="panel-head">
              <h3 class="mono"><span class="request-method">${selected.method}</span> ${new URL(selected.url).pathname}</h3>
              <button
                class="btn"
                title="Edit and resend this request"
                aria-haspopup="dialog"
                ?disabled=${!view.ready}
                @click=${replay}
              >Replay</button>
            </div>
            <casl-tabs
              .items=${details}
              .selected=${this.#detail}
              label="Request details"
              @tab-change=${selectDetail}
            >
              <div class="body request-content">
                <div class="group result">
                  ${statusPill(selected.status)}
                  <span class="pill">${selected.scenario} · ${selected.identity}</span>
                  <span class="pill" title=${selected.id}>${selected.id.slice(0, 8)}</span>
                </div>
            ${keyed(this.#detail, html`<div class="tab-enter">${this.#detail === "Trace" ? executionTimeline(selected) : headersAndBody(selected)}</div>`)}
              </div>
            </casl-tabs>`
          : html`<p class="empty">Select a request to inspect its execution.</p>`}
      </div>`;
  }
}
