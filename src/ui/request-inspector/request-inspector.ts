import { ContextConsumer } from "@lit/context";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import type { Selection } from "../services/client.ts";
import type { Identity } from "../../app/domain.ts";
import { defaultApiBase, traceMessage, type HttpTrace } from "../../app/protocol.ts";
import { docsLinkStyles } from "../shared/docs-link.ts";
import { dialogStyles, panelStyles, sharedStyles } from "../shared/styles.ts";
import { clientContext } from "../shared/client-context.ts";
import { RequestComposer } from "./request-composer.ts";
import { requestComposerDialog } from "./request-composer-dialog.ts";
import { RequestDetail } from "./request-detail.ts";
import { requestList } from "./request-list.ts";
import { inspectorToolbar } from "./inspector-toolbar.ts";
import { requestInspectorStyles } from "./styles.ts";

export { InspectorRequestEvent, InspectorRefreshEvent } from "./request-composer.ts";

export class RequestInspectorElement extends LitElement {
  static properties = {
    apiBase: { attribute: "api-base" },
    selection: { attribute: false },
    runtimeKey: { attribute: false },
    users: { attribute: false },
    ready: { type: Boolean },
  };

  static styles = [sharedStyles, docsLinkStyles, panelStyles, dialogStyles, requestInspectorStyles];

  apiBase = defaultApiBase;
  selection?: Selection;
  runtimeKey = "";
  users: Identity[] = [];
  ready = false;
  #listeners?: AbortController;
  #unsubscribeStart?: () => void;

  constructor() {
    super();
    new ContextConsumer(this, {
      context: clientContext,
      subscribe: true,
      callback: (client) => {
        this.#unsubscribeStart?.();
        this.#unsubscribeStart = client.onStart(id => this.#track(id));
      },
    });
  }

  #traces: HttpTrace[] = [];
  #selected?: string;
  #ignored = new Set<string>();
  #handles = new Set<string>();
  readonly #composer = new RequestComposer(this);
  readonly #detail = new RequestDetail(() => this.requestUpdate());

  closeComposer() {
    this.#composer.close();
  }

  connectedCallback() {
    super.connectedCallback();
    this.#listeners = new AbortController();
    navigator.serviceWorker?.addEventListener("message", this.#receive, { signal: this.#listeners.signal });
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#unsubscribeStart?.();
    this.#unsubscribeStart = undefined;
    super.disconnectedCallback();
  }

  protected willUpdate(changed: PropertyValues<this>) {
    const previous = changed.get("selection");
    const selectionChanged = changed.has("selection") && (
      previous?.session !== this.selection?.session
      || previous?.scenario !== this.selection?.scenario
      || previous?.identity !== this.selection?.identity
    );
    const runtimeChanged = changed.has("apiBase") || changed.has("runtimeKey");
    if (selectionChanged || runtimeChanged) {
      this.#composer.reset();
      if (previous?.session !== this.selection?.session || runtimeChanged) this.clear();
    }
  }

  #receive = (event: MessageEvent) => {
    if (!this.selection || event.data?.type !== traceMessage) return;
    const trace = event.data.trace as HttpTrace;
    if (this.#capture(trace)) this.#notify("inspector-capture", trace);
  };

  #notify(type: string, detail: unknown) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  get #apiBase() {
    return this.apiBase.replace(/\/+$/, "");
  }

  #track(id: string) {
    this.#handles.add(id);
    if (this.#handles.size > 200) this.#handles.delete(this.#handles.values().next().value!);
  }

  #capture(trace: HttpTrace) {
    if (trace.session !== this.selection!.session || this.#ignored.has(trace.id)) return;
    const url = new URL(trace.url);
    if (url.origin !== location.origin || !url.pathname.startsWith(`${this.#apiBase}/`))
      return;
    this.#traces = [trace, ...this.#traces.filter(row => row.id !== trace.id)].slice(0, 100);
    this.requestUpdate();
    return true;
  }

  clear() {
    this.#ignored = new Set([...this.#handles, ...this.#traces.map(row => row.id)]);
    this.#traces = [];
    this.#selected = undefined;
    this.#composer.clearMessage();
  }

  select(id: string | undefined) {
    this.#selected = id;
    this.#detail.reset();
    this.requestUpdate();
  }

  render() {
    if (!this.selection) return nothing;
    const { scenario, identity } = this.selection;
    const selected
      = this.#traces.find(trace => trace.id === this.#selected)
        ?? this.#traces.find(
          trace =>
            trace.scenario === scenario
            && trace.identity === identity
            && trace.request.headers["x-playground-operation"] === "list-projects",
        )
        ?? this.#traces[0];
    return html`
      <section
        class="panel network"
        data-active=${true}
        aria-labelledby="inspector-heading"
      >
        ${inspectorToolbar({
          hasTraces: !!this.#traces.length,
          ready: this.ready,
          clear: () => {
            this.clear();
            this.#notify("inspector-interaction", { interaction: "clear" });
          },
          compose: () => this.#composer.open(),
        })}
        ${this.#composer.message
          ? html`<div class="body" role="status">${this.#composer.message}</div>`
          : nothing}
        <div class="request-grid">
          ${requestList(this.#traces, selected, this.#apiBase, (trace) => {
            this.select(trace.id);
            this.#notify("inspector-interaction", { interaction: "select", requestId: trace.id });
          })}
          ${this.#detail.render({
            selected,
            ready: this.ready,
            replay: trace => void this.#composer.replay(trace),
            selectDetail: detail => this.#notify("inspector-interaction", {
              interaction: "request-detail",
              detail,
            }),
          })}
        </div>
      </section>
      ${requestComposerDialog(this.#composer.view())}
    `;
  }
}

if (!customElements.get("casl-request-inspector"))
  customElements.define("casl-request-inspector", RequestInspectorElement);

declare global {
  interface HTMLElementTagNameMap {
    "casl-request-inspector": RequestInspectorElement;
  }
}
