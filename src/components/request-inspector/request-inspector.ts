import { html, nothing } from 'lit';
import type { HttpTrace } from '../../runtime/protocol';
import { docsLink } from '../shared/docs-link';
import { requestDetail, type RequestDetailView } from './request-detail';
import { requestList } from './request-list';

interface InspectorView extends RequestDetailView {
  active: boolean;
  traces: HttpTrace[];
  apiBase: string;
  message: string;
  clear: () => void;
  openComposer: () => void;
  select: (trace: HttpTrace) => void;
}

export function inspector(view: InspectorView) {
  return html`<section
      class="panel network"
      data-active=${view.active}
      aria-labelledby="inspector-heading"
    >
      <div class="panel-head">
        <h2 id="inspector-heading"><span aria-hidden="true">≋</span> Request inspector</h2>
        <div class="group">
          ${docsLink('advanced/debugging-testing/#debugging', 'Debug authorization')}
          <button @click=${view.clear} ?disabled=${!view.traces.length}>Clear</button>
          <button
            class="primary"
            aria-haspopup="dialog"
            ?disabled=${!view.ready}
            @click=${view.openComposer}
          >Compose request</button>
        </div>
      </div>
    ${view.message ? html`<div class="body" role="status">${view.message}</div>` : nothing}
      <div class="request-grid">
        ${requestList(view.traces, view.selected, view.apiBase, view.select)}
        ${requestDetail(view)}
      </div>
    </section>`;
}
