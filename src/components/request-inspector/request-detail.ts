import { html } from "lit";
import { keyed } from "lit/directives/keyed.js";
import type { HttpTrace } from "../../runtime/protocol";
import "../shared/tabs";
import { executionTimeline, statusPill } from "./execution-timeline";
import { headersAndBody } from "./payload";

const details = ["Trace", "Headers & body"] as const;
export type RequestDetail = typeof details[number];

export interface RequestDetailView {
  selected?: HttpTrace;
  ready: boolean;
  detail: RequestDetail;
  replay: (trace: HttpTrace) => void;
  selectDetail: (detail: RequestDetail) => void;
}

export function requestDetail(view: RequestDetailView) {
  const { selected } = view;
  return html`<div class="request-detail">
      ${selected
        ? html`
          <div class="panel-head">
            <h3 class="mono">${selected.method} ${new URL(selected.url).pathname}</h3>
            <button
              class="btn"
              title="Edit and resend this request"
              aria-haspopup="dialog"
              ?disabled=${!view.ready}
              @click=${() => view.replay(selected)}
            >Replay</button>
          </div>
          <casl-tabs
            .items=${details}
            .selected=${view.detail}
            label="Request details"
            @tab-change=${(event: CustomEvent<RequestDetail>) => view.selectDetail(event.detail)}
          >
            <div class="body request-content">
              <div class="group result">
                ${statusPill(selected.status)}
                <span class="pill">${selected.scenario} · ${selected.identity}</span>
                <span class="pill" title=${selected.id}>${selected.id.slice(0, 8)}</span>
              </div>
            ${keyed(view.detail, html`<div class="tab-enter">${view.detail === "Trace" ? executionTimeline(selected) : headersAndBody(selected)}</div>`)}
            </div>
          </casl-tabs>`
        : html`<p class="empty">Select a request to inspect its execution.</p>`}
    </div>`;
}
