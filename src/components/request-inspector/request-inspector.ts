import { ContextConsumer } from "@lit/context";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { readResponse, replayDraft, type RequestDraft, type Selection } from "../../app/client";
import type { Identity, UserDirectory } from "../../app/domain";
import { defaultApiBase, traceMessage, type HttpTrace } from "../../runtime/protocol";
import { findScenario } from "../../scenarios";
import { modal, syncDialog, type DialogActions, type DialogContent } from "../playground/dialog";
import { docsLink, docsLinkStyles } from "../shared/docs-link";
import { dialogStyles, panelStyles, sharedStyles } from "../shared/styles";
import { clientContext } from "../shared/client-context";
import { downloadResponse } from "../shared/download-response";
import { requestComposer } from "./request-composer";
import { requestDetail, type RequestDetail } from "./request-detail";
import { requestList } from "./request-list";
import { requestInspectorStyles } from "./styles";

type ComposerDialog = {
  kind: "composer";
  replay?: { draft: RequestDraft; selection: Selection; users?: Identity[] };
};
type ComposerOperation = "compose" | "replay";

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

  static styles = [sharedStyles, docsLinkStyles, panelStyles, dialogStyles, requestInspectorStyles];

  apiBase = defaultApiBase;
  selection?: Selection;
  runtimeKey = "";
  users: Identity[] = [];
  ready = false;
  private _dialog?: ComposerDialog;
  private _error = "";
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
  #detail: RequestDetail = "Trace";
  #draft: RequestDraft = {
    method: "PATCH",
    path: "/projects/atlas",
    body: "{\n  \"name\": \"Atlas API updated\"\n}",
  };

  #message = "";
  #sendToken?: symbol;
  #ignored = new Set<string>();
  #handles = new Set<string>();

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
    this.#unsubscribeStart?.();
    this.#unsubscribeStart = undefined;
    this.#sendToken = undefined;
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
      this.#sendToken = undefined;
      this.#setMessage("");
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
    if (this.#capture(trace)) this.#notify("inspector-capture", trace);
  };

  #notify(type: string, detail: unknown) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  #openComposer(dialog: ComposerDialog) {
    this._error = "";
    this._dialog = dialog;
    this.#notify("inspector-interaction", { interaction: "composer", open: true });
  }

  #request(draft: RequestDraft, operation: string, selection: Selection) {
    const event = new InspectorRequestEvent(draft, operation, selection);
    this.dispatchEvent(event);
    if (!event.response) throw new Error("Inspector request was not handled.");
    return event.response;
  }

  get #apiBase() {
    return this.apiBase.replace(/\/+$/, "");
  }

  #listUsers(selection: Selection) {
    return this.#request({ method: "GET", path: "/users" }, "list-users", selection)
      .then(readResponse<UserDirectory>).then(directory => directory.users);
  }

  async #refresh() {
    const event = new InspectorRefreshEvent();
    this.dispatchEvent(event);
    if (!event.completion) throw new Error("Inspector refresh was not handled.");
    await event.completion;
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
    this.#setMessage("");
  }

  select(id: string | undefined) {
    this.#selected = id;
    this.#detail = "Trace";
    this.requestUpdate();
  }

  #setMessage(message: string) {
    this.#message = message;
    this.requestUpdate();
  }

  async #send(draft: RequestDraft, operation: ComposerOperation, selection: Selection) {
    const token = Symbol();
    this.#sendToken = token;
    this.#notify("inspector-interaction", { interaction: operation });
    this.#message = "Sending request…";
    this.select(undefined);
    try {
      const response = await this.#request(draft, operation, selection);
      if (this.#sendToken === token) {
        this.select(response.headers.get("x-request-id") ?? undefined);
        this.#setMessage(`${draft.method} ${draft.path} · HTTP ${response.status}`);
      }
      const mutation = !["GET", "HEAD", "OPTIONS"].includes(draft.method);
      if (
        mutation
        && response.ok
        && selection.scenario === this.selection!.scenario
        && this.#sendToken === token
      )
        await this.#refresh();
      if (response.ok && response.headers.get("content-type")?.startsWith("application/sql"))
        await downloadResponse(response);
    }
    catch (error) {
      if (this.#sendToken === token)
        this.#setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  #compose(event: SubmitEvent) {
    event.preventDefault();
    const dialog = this._dialog;
    if (!dialog || !this.ready) return;
    const { replay } = dialog;
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const identity = data.get("identity");
    if (typeof identity !== "string" || !identity) return;
    const selection = { ...(replay?.selection ?? this.selection!), identity };
    const operation = replay ? "replay" : "compose";
    try {
      const rawHeaders = String(data.get("headers") ?? "").trim();
      const headers = rawHeaders ? JSON.parse(rawHeaders) : {};
      if (
        !headers
        || typeof headers !== "object"
        || Array.isArray(headers)
        || Object.values(headers).some(value => typeof value !== "string")
      ) {
        throw new Error("Headers must be a JSON object with string values.");
      }
      const draft = { ...(replay?.draft ?? this.#draft), headers };
      if (!replay) this.#draft = draft;
      this.closeComposer();
      void this.#send(draft, operation, selection);
    }
    catch (error) {
      this._error = error instanceof Error ? error.message : String(error);
    }
  }

  async #replay(trace: HttpTrace) {
    let selection: Selection | undefined;
    try {
      const scenario = findScenario(trace.scenario);
      if (!scenario) throw new Error("This request has no replayable scenario.");
      const draft = replayDraft(this.#apiBase, trace);
      selection = {
        session: this.selection!.session,
        scenario: scenario.id,
        identity: trace.identity,
      };
      this.#openComposer({
        kind: "composer",
        replay: { draft, selection },
      });
      if (scenario.id === this.selection!.scenario) return;
      const users = await this.#listUsers({
        ...selection,
        identity: scenario.seed.identities[0].id,
      });
      const dialog = this._dialog;
      if (dialog?.replay?.selection === selection) {
        this._dialog = { ...dialog, replay: { ...dialog.replay, users } };
      }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const dialog = this._dialog;
      if (!selection) this.#setMessage(message);
      else if (dialog?.replay?.selection === selection) {
        this._error = `Could not load users. Reopen Replay to try again. ${message}`;
      }
    }
  }

  #composerDialog(
    dialog: ComposerDialog,
    currentUsers: Identity[],
    view: DialogActions,
    error: string,
  ): DialogContent {
    const { replay } = dialog;
    const users
      = replay && replay.selection.scenario !== this.selection!.scenario
        ? replay.users
        : currentUsers;
    return {
      title: "Compose request",
      wide: true,
      body: requestComposer({
        apiBase: this.#apiBase,
        ready: view.ready,
        draft: replay?.draft ?? this.#draft,
        replay: replay?.selection,
        identity: replay?.selection.identity ?? this.selection!.identity,
        users,
        usersFailed: !users && !!error,
        cancel: () => view.dismiss(),
        send: event => this.#compose(event),
        updateDraft: (draft) => {
          if (dialog.replay)
            this._dialog = { ...dialog, replay: { ...dialog.replay, draft } };
          else {
            this.#draft = draft;
            this.requestUpdate();
          }
        },
      }),
    };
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
    const actions = {
      ready: this.ready,
      busy: false,
      dismiss: (event?: Event) => {
        event?.preventDefault();
        this.closeComposer();
      },
    };
    return html`
      <section
        class="panel network"
        data-active=${true}
        aria-labelledby="inspector-heading"
      >
        <div class="panel-head">
          <h2 id="inspector-heading"><span aria-hidden="true">≋</span> Request inspector</h2>
          <div class="group">
            ${docsLink("advanced/debugging-testing/#debugging", "Debug authorization")}
            <button @click=${() => {
              this.clear();
              this.#notify("inspector-interaction", { interaction: "clear" });
            }} ?disabled=${!this.#traces.length}>Clear</button>
            <button
              class="primary"
              aria-haspopup="dialog"
              ?disabled=${!this.ready}
              @click=${() => this.#openComposer({ kind: "composer" })}
            >Compose request</button>
          </div>
        </div>
    ${this.#message ? html`<div class="body" role="status">${this.#message}</div>` : nothing}
        <div class="request-grid">
          ${requestList(this.#traces, selected, this.#apiBase, (trace) => {
            this.select(trace.id);
            this.#notify("inspector-interaction", { interaction: "select", requestId: trace.id });
          })}
          ${requestDetail({
            selected,
            ready: this.ready,
            detail: this.#detail,
            replay: trace => void this.#replay(trace),
            selectDetail: (detail) => {
              if (this.#detail !== detail) {
                this.#detail = detail;
                this.requestUpdate();
              }
              this.#notify("inspector-interaction", { interaction: "request-detail", detail });
            },
          })}
        </div>
      </section>
      ${modal(
        this._dialog?.kind,
        this._dialog
        && this.#composerDialog(this._dialog, this.users, actions, this._error),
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
