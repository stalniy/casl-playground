import { html } from "lit";
import { map } from "lit/directives/map.js";
import type { HttpTrace } from "../../app/protocol.ts";

export function requestList(
  traces: HttpTrace[],
  selected: HttpTrace | undefined,
  apiBase: string,
  select: (trace: HttpTrace) => void,
) {
  return html`
    <div class="request-list" aria-label="Captured requests">
      ${traces.length
        ? map(traces, (trace) => {
            const url = new URL(trace.url);
            const endpoint = url.pathname.slice(apiBase.length) + url.search;
            const selectTrace = () => select(trace);
            return html`
              <button
                class="btn request-row"
                aria-pressed=${trace.id === selected?.id}
                title=${trace.url}
                @click=${selectTrace}
              >
                <span>${trace.method}</span><span>${endpoint}</span>
                <span class=${trace.status < 400 ? "ok" : "failed"}>${trace.status}</span>
                <time>${trace.duration.toFixed(1)} ms</time>
              </button>`;
          })
        : html`<p class="empty">Requests appear here as the application uses the API.</p>`}
    </div>`;
}
