import { LitElement, html, nothing, type PropertyValues } from "lit";
import { readResponse, type RequestDraft, type Selection } from "../../app/client";
import type { Identity, UserDirectory } from "../../app/domain";
import { defaultApiBase, traceMessage, type HttpTrace } from "../../runtime/protocol";
import { modal, syncDialog } from "../playground/dialog";
import { dialogStyles, panelStyles, sharedStyles } from "../shared/styles";
import { downloadResponse } from "../shared/download-response";
import { RequestInspector, type ComposerDialog, type InspectorObservation } from "./controller";
import { requestInspectorStyles } from "./styles";

export type InspectorObservationDetail =
  | { action: "inspector"; interaction: InspectorObservation }
  | { action: "dialog-open"; dialog: "composer" | "replay" }
  | { action: "request"; operation: "compose" | "replay"; outcome: "invalid" };

export class InspectorRequestEvent extends CustomEvent<{
  draft: RequestDraft;
  operation: string;
  selection: Selection;
}> {
  response?: Promise<Response>;

  constructor(draft: RequestDraft, operation: string, selection: Selection) {
    super("inspector-request", { detail: { draft, operation, selection }, bubbles: true, composed: true });
  }
}

export class InspectorRefreshEvent extends Event {
  completion?: Promise<void>;

  constructor() {
    super("inspector-refresh", { bubbles: true, composed: true });
  }
}

export class RequestInspectorElement extends LitElement {
  static properties = {
    apiBase: { attribute: "api-base" },
    selection: { attribute: false },
    runtimeKey: { attribute: false },
    users: { attribute: false },
    ready: { type: Boolean },
    _dialog: { state: true },
    _error: { state: true },
  };

  static styles = [sharedStyles, panelStyles, dialogStyles, requestInspectorStyles];

  apiBase = defaultApiBase;
  selection?: Selection;
  runtimeKey = "";
  users: Identity[] = [];
  ready = false;
  private _dialog?: ComposerDialog;
  private _error = "";
  #listeners?: AbortController;

  readonly #inspector = new RequestInspector({
    apiBase: () => this.apiBase.replace(/\/+$/, ""),
    selection: () => this.selection!,
    ready: () => this.ready,
    update: () => this.requestUpdate(),
    emit: detail => this.#notify("inspector-interaction", detail),
    observe: interaction => this.#observe({ action: "inspector", interaction }),
    composer: () => this._dialog,
    openComposer: dialog => this.#openComposer(dialog),
    updateComposer: (dialog) => { this._dialog = dialog; },
    closeComposer: () => this.closeComposer(),
    setError: (message) => { this._error = message; },
    invalid: (operation, selection) =>
      this.#observe({ action: "request", operation, outcome: "invalid" }, selection),
    listUsers: selection => this.#request({ method: "GET", path: "/users" }, "list-users", selection)
      .then(readResponse<UserDirectory>).then(directory => directory.users),
    send: (draft, operation, selection) => this.#request(draft, operation, selection),
    refresh: async () => {
      const event = new InspectorRefreshEvent();
      this.dispatchEvent(event);
      if (!event.completion) throw new Error("Inspector refresh was not handled.");
      await event.completion;
    },
    download: downloadResponse,
  });

  track(id: string) { this.#inspector.track(id); }

  select(id: string | undefined) { this.#inspector.select(id); }

  clear() { this.#inspector.clear(); }

  closeComposer() {
    if (this._dialog) this.#notify("inspector-interaction", { interaction: "composer", open: false });
    this._dialog = undefined;
    this._error = "";
  }

  connectedCallback() {
    super.connectedCallback();
    this.#listeners = new AbortController();
    navigator.serviceWorker?.addEventListener("message", this.#receive, { signal: this.#listeners.signal });
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#inspector.cancelSend();
    this.closeComposer();
    this.renderRoot.querySelector("dialog")?.close();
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
      this.#inspector.selectionChanged();
      this.closeComposer();
      if (previous?.session !== this.selection?.session || runtimeChanged) this.clear();
    }
  }

  protected updated() {
    if (this.isConnected) syncDialog(this.renderRoot, !!this._dialog);
  }

  #receive = (event: MessageEvent) => {
    if (!this.selection || event.data?.type !== traceMessage) return;
    const trace = event.data.trace as HttpTrace;
    if (this.#inspector.capture(trace)) this.#notify("inspector-capture", trace);
  };

  #notify(type: string, detail: unknown) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  #observe(observation: InspectorObservationDetail, selection = this.selection!) {
    this.#notify("inspector-observe", { observation, selection });
  }

  #openComposer(dialog: ComposerDialog) {
    this._error = "";
    this._dialog = dialog;
    this.#notify("inspector-interaction", { interaction: "composer", open: true });
    this.#observe({ action: "dialog-open", dialog: dialog.replay ? "replay" : "composer" }, dialog.replay?.selection);
  }

  #request(draft: RequestDraft, operation: string, selection: Selection) {
    const event = new InspectorRequestEvent(draft, operation, selection);
    this.dispatchEvent(event);
    if (!event.response) throw new Error("Inspector request was not handled.");
    return event.response;
  }

  render() {
    if (!this.selection) return nothing;
    const actions = {
      ready: this.ready,
      busy: false,
      dismiss: (event?: Event) => {
        event?.preventDefault();
        this.closeComposer();
      },
    };
    return html`
      ${this.#inspector.render(true)}
      ${modal(
        this._dialog?.kind,
        this._dialog
        && this.#inspector.composerDialog(this._dialog, this.users, actions, this._error),
        this._error,
        actions,
      )}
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
