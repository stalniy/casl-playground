import { html } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import type { HttpTrace } from '../../runtime/protocol';
import { executionTimeline, statusPill } from './execution-timeline';
import { headersAndBody } from './payload';

const details = ['Trace', 'Headers & body'] as const;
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
      ${selected ? html`
        <div class="panel-head">
          <h3 class="mono">${selected.method} ${new URL(selected.url).pathname}</h3>
          <button
            title="Edit and resend this request"
            aria-haspopup="dialog"
            ?disabled=${!view.ready}
            @click=${() => view.replay(selected)}
          >Replay</button>
        </div>
        <div class="tabs" aria-label="Request details">
          ${details.map(item => html`<button
              aria-pressed=${view.detail === item}
              @click=${() => view.selectDetail(item)}
            >${item}</button>`)}
        </div>
        <div class="body request-content">
          <div class="group result">
            ${statusPill(selected.status)}
            <span class="pill">${selected.scenario} · ${selected.identity}</span>
            ${new URL(selected.url).pathname.includes('/use-cases/') && selected.request.headers['x-playground-relationships']
              ? html`<span class="pill">${selected.request.headers['x-playground-relationships'] === 'sql' ? 'SQL relations' : 'Denormalized'}</span>` : ''}
            <span class="pill" title=${selected.id}>${selected.id.slice(0, 8)}</span>
          </div>
            ${keyed(view.detail, html`<div class="tab-enter">${view.detail === 'Trace' ? executionTimeline(selected) : headersAndBody(selected)}</div>`)}
        </div>` : html`<p class="empty">Select a request to inspect its execution.</p>`}
    </div>`;
}
