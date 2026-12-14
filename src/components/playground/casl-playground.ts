import { LitElement, html, nothing, type PropertyValues } from "lit";
import { Ability, createMongoAbility, type AnyAbility } from "@casl/ability";
import { execute, readResponse, type RequestDraft, type Selection } from "../../app/client";
import type { AbilityDefinition, ScenarioId, UserDirectory } from "../../app/domain";
import { defaultApiBase, traceMessage, type HttpTrace } from "../../runtime/protocol";
import { connectRuntime } from "../../runtime/register";
import { findScenario, scenarios } from "../../scenarios";
import "../pm-app/dynamic-app";
import "../shared/tabs";
import type { Entity } from "../../api/db/model";
import "./schema-seeds";
import "./header";
import { SchemaDrafts } from "./schema-drafts";
import {
  RequestInspector,
  type ComposerDialog,
  type InspectorObservation,
} from "../request-inspector/controller";
import { requestInspectorStyles } from "../request-inspector/styles";
import { sharedStyles, panelStyles, dialogStyles } from "../shared/styles";
import { json } from "../shared/json";
import { type AuthorizationRequestEvent, type AuthorizationAppliedEvent, type AuthorizationView } from "./authorization";
import "./authorization";
import { tools, type RuntimeState, type Theme } from "./chrome";
import { confirmation, modal, syncDialog, type DialogActions, type DialogContent } from "./dialog";
import { playgroundStyle } from "./playground-style";
import { theme } from "./theme";

type Area = "Application" | "Settings" | "Inspector";
type RequestOperation = string;
type Dialog =
  | ComposerDialog
  | { kind: "reset-session" }
  | { kind: "restore-ability" };

type Observation =
  | { action: "runtime"; outcome: "ready" | "error" }
  | { action: "scenario-change" }
  | { action: "area-change"; area: Area }
  | { action: "authorization-detail"; detail: "rules" }
  | { action: "inspector"; interaction: InspectorObservation }
  | { action: "dialog-open"; dialog: Dialog["kind"] | "replay" }
  | ({ action: "request"; operation: RequestOperation } & (
    | { outcome: "success" | "http-error"; status: number }
    | { outcome: "error" | "invalid" }
    ));

export type CaslObserveDetail = Observation & Pick<Selection, "scenario">;

export class CaslPlayground extends LitElement {
  static styles = [
    theme,
    sharedStyles,
    panelStyles,
    dialogStyles,
    playgroundStyle,
    requestInspectorStyles,
  ];

  static properties = {
    scenario: { reflect: true, useDefault: true },
    mode: { reflect: true, useDefault: true },
    theme: { reflect: true, useDefault: true },
    session: { type: String },
    apiBase: { attribute: "api-base", useDefault: true },
    workerUrl: { attribute: "worker-url" },
    workerScope: { attribute: "worker-scope" },
    identity: { reflect: true, useDefault: true },
    _runtime: { state: true },
    _error: { state: true },
    _loading: { state: true },
    _directory: { state: true },
    _area: { state: true },
    _entities: { state: true },
    _records: { state: true },
    _settingsTab: { state: true },
    _dialog: { state: true },
    _dialogBusy: { state: true },
    _dialogError: { state: true },
  };

  scenario: ScenarioId = "abac";
  mode: "full" | "compact" = "full";
  theme: Theme = "auto";
  session?: string;
  apiBase = defaultApiBase;
  workerUrl?: string;
  workerScope?: string;
  identity = "alice";

  private _runtime: RuntimeState = "starting";
  private _error = "";
  private _loading = true;
  private _directory?: { scope: string; data: UserDirectory };
  private _area: Area = "Application";
  private _settingsTab: "Authorization" | "Schema & Seeds" = "Authorization";
  private _entities: Entity[] = [];
  private _records: Record<string, Record<string, string | number | null>[]> = {};
  readonly #schema = new SchemaDrafts({
    scope: () => this.#databaseScopeKey,
    request: (draft, operation) => this.#observedRequest(draft, operation),
    applied: async (response) => {
      this.#inspector.select(response.headers.get("x-request-id") ?? undefined);
      await this.#refresh(true);
    },
    update: () => this.requestUpdate(),
  });

  #approvedContextChange = false;
  private _dialog?: Dialog;
  private _dialogBusy = false;
  private _dialogError = "";

  readonly #instance = `embed-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`;
  #connection = 0;
  #load?: AbortController;
  #opToken?: symbol;
  #listeners?: AbortController;
  #online?: string;
  #loadedAbility?: { key: string; value: AnyAbility };
  readonly #inspector = new RequestInspector({
    apiBase: () => this.apiBase.replace(/\/+$/, ""),
    selection: () => this.#selection,
    ready: () => this.#ready,
    update: () => this.requestUpdate(),
    emit: detail => this.#emit("inspector", detail),
    observe: interaction => this.#observe({ action: "inspector", interaction }),
    composer: () => (this._dialog?.kind === "composer" ? this._dialog : undefined),
    openComposer: dialog => this.#openDialog(dialog),
    updateComposer: (dialog) => {
      this._dialog = dialog;
    },
    closeComposer: () => this.#closeDialog(),
    setError: (message) => {
      this._dialogError = message;
    },
    invalid: (operation, selection) =>
      this.#observe({ action: "request", operation, outcome: "invalid" }, selection),
    listUsers: selection => this.#listUsers(selection).then(directory => directory.users),
    send: (draft, operation, selection) => this.#observedRequest(draft, operation, selection),
    refresh: () => this.#refresh(),
    download: response => this.#downloadResponse(response),
  });

  get #authorization() {
    return this.renderRoot.querySelector("casl-authorization");
  }

  get #abilityKey() {
    return json([this.#scopeKey, this.#user]);
  }

  get #ability() {
    if (this.#loadedAbility?.key === this.#abilityKey) return this.#loadedAbility.value;
    return this.#scenario.id === "claims" ? new Ability<string>() : createMongoAbility();
  }

  get #scenario() {
    return findScenario(this.scenario) ?? scenarios[3];
  }

  get #directory() {
    return this._directory?.scope === this.#scopeKey ? this._directory.data : undefined;
  }

  get #users() {
    return this.#directory?.users ?? this.#scenario.seed.identities;
  }

  get #user() {
    return this.#users.find(user => user.id === this.identity) ?? this.#users[0];
  }

  get #selection() {
    return {
      scenario: this.#scenario.id,
      identity: this.#user.id,
      session: this.session ?? this.#instance,
    } as const;
  }

  get #databaseScopeKey() {
    return json([this.#connectionKey, this.session ?? this.#instance]);
  }

  get #scopeKey() {
    return json([this.#connectionKey, this.session ?? this.#instance, this.#scenario.id]);
  }

  get #connectionKey() {
    return json([this.apiBase, this.workerUrl, this.workerScope]);
  }

  get #ready() {
    return this._runtime === "ready";
  }

  connectedCallback() {
    super.connectedCallback();
    this.#listeners = new AbortController();
    navigator.serviceWorker?.addEventListener("message", this.#receive, {
      signal: this.#listeners.signal,
    });
    navigator.serviceWorker?.addEventListener("controllerchange", this.#controllerChanged, {
      signal: this.#listeners.signal,
    });
    if (this.hasUpdated) void this.#start();
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#load?.abort();
    this.#online = undefined;
    this.#opToken = undefined;
    this.#inspector.cancelSend();
    this._dialogBusy = false;
    this.#authorization?.cancel();
    this.#closeDialog();
    this.renderRoot.querySelector("dialog")?.close();
    this.#connection++;
    super.disconnectedCallback();
  }

  protected willUpdate(changed: PropertyValues<this>) {
    const scenarioChanged = changed.has("scenario") && changed.get("scenario") !== this.scenario;
    const sessionChanged = changed.has("session") && changed.get("session") !== this.session;
    if (
      (scenarioChanged || sessionChanged)
      && !this.#approvedContextChange
      && !this.#confirmDiscard()
    ) {
      if (scenarioChanged) this.scenario = changed.get("scenario")!;
      if (sessionChanged) this.session = changed.get("session");
    }
    this.#approvedContextChange = false;
  }

  #confirmDiscard() {
    if (!this.#authorization?.dirty) return true;
    return window.confirm("Discard unsaved ability changes and switch context?");
  }

  protected updated(changed: PropertyValues<this>) {
    if (!this.isConnected) return;
    if (changed.has("scenario") && changed.get("scenario") !== undefined)
      this.#emit("scenario-change", { scenario: this.#scenario.id });
    if (changed.has("identity") && changed.get("identity") !== undefined)
      this.#emit("identity-change", { identity: this.#user });
    const runtimeChanged = (["apiBase", "workerUrl", "workerScope"] as const).some(key =>
      changed.has(key));
    const scenarioChanged = changed.has("scenario") && changed.get("scenario") !== this.scenario;
    const sessionChanged = changed.has("session") && changed.get("session") !== this.session;
    const selectionChanged = scenarioChanged || sessionChanged || changed.has("identity");
    if (runtimeChanged || sessionChanged || scenarioChanged) {
      this.#authorization?.invalidate();
    }
    if (selectionChanged || runtimeChanged) {
      this.#opToken = undefined;
      this._dialogBusy = false;
      this.#authorization?.cancel();
      this.#closeDialog();
    }
    if (selectionChanged) {
      this.#inspector.selectionChanged();
      if (sessionChanged) this.#inspector.clear();
    }
    if (runtimeChanged || this.#connection === 0) {
      if (this.#connection !== 0) this.#inspector.clear();
      void this.#start();
    }
    else if (selectionChanged) {
      if (this.#ready) void this.#refresh(true);
      else if (this.#online && this._runtime === "starting") void this.#start();
    }
    syncDialog(this.renderRoot, !!this._dialog);
  }

  #openDialog(dialog: Dialog) {
    this._dialogError = "";
    this._dialog = dialog;
    if (dialog.kind === "composer")
      this.#emit("inspector", { interaction: "composer", open: true });
    if (dialog.kind === "composer" && dialog.replay) {
      this.#observe({ action: "dialog-open", dialog: "replay" }, dialog.replay.selection);
    }
    else {
      this.#observe({ action: "dialog-open", dialog: dialog.kind });
    }
  }

  #closeDialog() {
    if (this._dialog?.kind === "composer")
      this.#emit("inspector", { interaction: "composer", open: false });
    this._dialog = undefined;
    this._dialogError = "";
  }

  #dismissDialog(event?: Event) {
    event?.preventDefault();
    if (!this._dialogBusy && !this.#authorization?.restoreState.busy) this.#closeDialog();
  }

  #emit(name: string, value: Record<string, unknown> = {}) {
    this.dispatchEvent(
      new CustomEvent(`casl-${name}`, {
        bubbles: true,
        composed: true,
        detail: { session: this.#selection.session, ...value },
      }),
    );
  }

  #observe(observation: Observation, { scenario } = this.#selection) {
    this.dispatchEvent(
      new CustomEvent<CaslObserveDetail>("casl-observe", {
        bubbles: true,
        composed: true,
        detail: { scenario, ...observation },
      }),
    );
  }

  #receive = (event: MessageEvent) => {
    if (event.data?.type !== traceMessage) return;
    const trace = event.data.trace as HttpTrace;
    if (this.#inspector.capture(trace)) this.#emit("request", { trace });
  };

  #controllerChanged = () => {
    if (this.#online) void this.#start();
  };

  async #start() {
    const sequence = ++this.#connection;
    const key = this.#connectionKey;
    this.#online = undefined;
    this.#load?.abort();
    this._runtime = "starting";
    this._error = "";
    this._loading = true;
    try {
      await connectRuntime({
        apiBase: this.apiBase,
        workerUrl: this.workerUrl,
        workerScope: this.workerScope,
      });
      if (sequence !== this.#connection || key !== this.#connectionKey) return;
      this.#online = key;
      await this.#refresh(true, sequence);
      if (sequence !== this.#connection) return;
      this._runtime = "ready";
      this.#emit("ready", { scenario: this.#scenario.id });
      this.#observe({ action: "runtime", outcome: "ready" });
    }
    catch (error) {
      if (sequence !== this.#connection) return;
      this._runtime = "error";
      this._loading = false;
      this._error = error instanceof Error ? error.message : String(error);
      this.#observe({ action: "runtime", outcome: "error" });
    }
  }

  async #request(
    draft: RequestDraft,
    operation: string,
    signal?: AbortSignal,
    selection: Selection = this.#selection,
  ) {
    return execute(
      this.apiBase,
      selection,
      {
        ...draft,
        headers: { ...draft.headers, "x-playground-operation": operation },
      },
      signal,
      id => this.#inspector.track(id),
    );
  }

  async #observedRequest(
    draft: RequestDraft,
    operation: RequestOperation,
    selection = this.#selection,
  ) {
    let response: Response;
    try {
      response = await this.#request(draft, operation, undefined, selection);
    }
    catch (error) {
      this.#observe({ action: "request", operation, outcome: "error" }, selection);
      throw error;
    }
    this.#observe(
      {
        action: "request",
        operation,
        outcome: response.ok ? "success" : "http-error",
        status: response.status,
      },
      selection,
    );
    return response;
  }

  async #refresh(clear = false, connecting?: number) {
    this.#load?.abort();
    const controller = new AbortController();
    this.#load = controller;
    if (clear) {
      this._entities = [];
      this._records = {};
      this._loading = true;
    }
    this._error = "";
    try {
      const scope = this.#scopeKey;

      const seedSelection = { ...this.#selection, identity: this.#scenario.seed.identities[0].id };

      const directory = await this.#listUsers(seedSelection, controller.signal);
      if (controller.signal.aborted || scope !== this.#scopeKey) return;
      this._directory = { scope, data: directory };
      const abilityKey = this.#abilityKey;
      const [model, policy] = await Promise.all([
        this.#request({ method: "GET", path: "/model" }, "read-model", controller.signal).then(
          readResponse<{ entities: Entity[]; sql: string; seeds: string }>,
        ),
        this.#request(
          { method: "GET", path: "/ability" },
          "read-ability",
          controller.signal,
        ).then(readResponse<AbilityDefinition>),
      ]);
      if (controller.signal.aborted || scope !== this.#scopeKey) return;
      const defaults = [
        "projects",
        "workspaces",
        "users",
        "project_memberships",
        "workspace_memberships",
      ];
      this._entities = [...model.entities].sort((a, b) => {
        const ai = defaults.indexOf(a.table),
          bi = defaults.indexOf(b.table);
        return (
          (ai < 0 ? defaults.length : ai) - (bi < 0 ? defaults.length : bi)
          || a.table.localeCompare(b.table)
        );
      });
      const entries = await Promise.all(
        model.entities.map(
          async entity =>
            [
              entity.table,
              await this.#request(
                { method: "GET", path: `/entities/${entity.table}` },
                `list-${entity.name}`,
                controller.signal,
              ).then(readResponse<Record<string, string | number | null>[]>),
            ] as const,
        ),
      );
      if (controller.signal.aborted || scope !== this.#scopeKey) return;
      this._records = Object.fromEntries(entries);
      this.#loadedAbility = {
        key: abilityKey,
        value: this.#scenario.id === "claims"
          ? new Ability<string>(policy.rules)
          : createMongoAbility(policy.rules),
      };
      this.#schema.load(this.#databaseScopeKey, model);
      this.#authorization?.load(scope, policy.source);
    }
    catch (error) {
      if (controller.signal.aborted) return;
      if (connecting !== undefined) throw error;
      this._error = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (!controller.signal.aborted) this._loading = false;
    }
  }

  #listUsers(selection: Selection, signal?: AbortSignal) {
    return this.#request({ method: "GET", path: "/users" }, "list-users", signal, selection).then(
      readResponse<UserDirectory>,
    );
  }

  async #resetSession() {
    if (!this.#ready || this.#opToken || this.#authorization?.busy) return;
    const op = Symbol();
    this.#opToken = op;
    this._dialogBusy = true;
    this._dialogError = "";
    try {
      const response = await this.#observedRequest({ method: "POST", path: "/reset-all" }, "reset-all");
      if (this.#opToken === op) {
        this.#inspector.select(response.headers.get("x-request-id") ?? undefined);
      }
      await readResponse(response);
      if (this.#opToken !== op || !this.isConnected) return;
      this.#schema.reset();
      await this.#refresh();
      if (this.#opToken === op) this.#closeDialog();
    }
    catch (error) {
      if (this.#opToken === op)
        this._dialogError = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (this.#opToken === op) {
        this.#opToken = undefined;
        this._dialogBusy = false;
      }
    }
  }

  async #downloadResponse(response: Response) {
    if (!response.ok) await readResponse(response);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = "casl-playground.sql";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async #download() {
    try {
      await this.#downloadResponse(
        await this.#observedRequest({ method: "GET", path: "/database" }, "download"),
      );
    }
    catch (error) {
      this._error = error instanceof Error ? error.message : String(error);
    }
  }

  async #authorizationApplied({ response, restore }: AuthorizationAppliedEvent["detail"]) {
    this.#inspector.select(response.headers.get("x-request-id") ?? undefined);
    if (restore) this.#closeDialog();
    await this.#refresh();
  }

  async #entityRequest(draft: RequestDraft, operation: string) {
    const response = await this.#observedRequest(draft, operation);
    this.#inspector.select(response.headers.get("x-request-id") ?? undefined);
    await readResponse(response);
    await this.#refresh();
  }

  #dialogContent(dialog: Dialog, view: DialogActions): DialogContent {
    switch (dialog.kind) {
      case "reset-session": {
        return {
          title: "Reset session?",
          confirm: true,
          body: confirmation(
            view,
            "Restore the default schema, seed data, and policies for this session.",
            "Confirm reset",
            () => this.#resetSession(),
          ),
        };
      }
      case "restore-ability":
        return {
          title: "Restore default ability?",
          confirm: true,
          body: confirmation(
            view,
            "Replace the saved policy with the default ability. Your project data will be kept.",
            "Restore default",
            () => void this.#authorization?.restore(),
          ),
        };
      case "composer":
        return this.#inspector.composerDialog(dialog, this.#users, view, this._dialogError);
    }
  }

  #keepFocusVisible(event: FocusEvent) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    requestAnimationFrame(() => {
      if (!target.matches(":focus-visible")) return;
      const topbar = this.renderRoot.querySelector("casl-playground-header");
      if (
        topbar
        && target.getBoundingClientRect().top < topbar.getBoundingClientRect().bottom + 4
      ) {
        target.scrollIntoView({ block: "center", inline: "nearest" });
      }
    });
  }

  render() {
    const scenario = this.#scenario;
    const user = this.#user;
    const ability = this.#ability;
    const dialog = this._dialog;
    const dialogView = {
      ready: this.#ready,
      busy: this._dialogBusy || !!this.#authorization?.restoreState.busy,
      dismiss: (event?: Event) => this.#dismissDialog(event),
    };
    return html`
      <div class="shell">
        <casl-playground-header
          sw-state=${this._runtime}
          theme=${this.theme}
          @theme-change=${(event: CustomEvent<Theme>) => {
            this.theme = event.detail;
          }}
        ></casl-playground-header>
        <main class="main" @focusin=${this.#keepFocusVisible}>
          <div class="intro">
            <div>
              <h1>Define permissions once. Enforce them everywhere.</h1>
              <p>Inspect the same CASL rules in the UI, API, and PostgreSQL.</p>
            </div>
          </div>
          ${this._error
            ? html`
              <div class="error group result" role="alert">
                ${this._error}
                ${this._runtime === "error"
                  ? html`<button @click=${() => this.#start()}>Retry</button>`
                  : nothing}
              </div>
              `
            : nothing}
          <casl-tabs
            class="mobile-tabs"
            .items=${["Application", "Settings", "Inspector"]}
            .selected=${this._area}
            label="Playground area"
            @tab-change=${(event: CustomEvent<Area>) => {
              const area = event.detail;
              if (this._area !== area) {
                this._area = area;
              }
              this.#emit("inspector", { interaction: "area", area });
            }}
          ></casl-tabs>
          <div class="layout">
            <casl-dynamic-app
              data-active=${this._area === "Application"}
              .view=${{
                active: this._area === "Application",
                entities: this._entities,
                records: this._records,
                users: this.#users,
                user,
                ability,
                scenario: scenario.id,
                busy: !this.#ready || this._loading,
                selectIdentity: (id: string) => {
                  this.identity = id;
                },
                request: (draft: RequestDraft, operation: string) =>
                  this.#entityRequest(draft, operation),
              }}
            ></casl-dynamic-app>
            <div class="panel settings-slot" data-active=${this._area === "Settings"}>
              <casl-tabs
                .items=${["Authorization", "Schema & Seeds"]}
                .selected=${this._settingsTab}
                label="Settings"
                @tab-change=${(event: CustomEvent<"Authorization" | "Schema & Seeds">) => {
                  this._settingsTab = event.detail;
                }}
              >
                <casl-authorization
                  data-active=${this._settingsTab === "Authorization"}
                  @authorization-state-change=${() => this.requestUpdate()}
                  @authorization-request=${(event: AuthorizationRequestEvent) => {
                    const { draft, operation } = event.detail;
                    event.response = this.#observedRequest(draft, operation);
                  }}
                  @authorization-applied=${(event: AuthorizationAppliedEvent) => {
                    event.completion = this.#authorizationApplied(event.detail);
                  }}
                  @authorization-restore=${() => this.#openDialog({ kind: "restore-ability" })}
                  @authorization-inspect=${(event: CustomEvent<"rules">) =>
                    this.#observe({ action: "authorization-detail", detail: event.detail })}
                  @scenario-select=${(event: CustomEvent<ScenarioId>) => {
                    const id = event.detail;
                    if (this.#scenario.id === id) return;
                    if (!this.#confirmDiscard()) {
                      event.preventDefault();
                      return;
                    }
                    this.#approvedContextChange = true;
                    this.scenario = id;
                    this.#observe({ action: "scenario-change" });
                  }}
                  .view=${{
                    active: this._settingsTab === "Authorization",
                    ready: this.#ready,
                    ability,
                    entities: this._entities,
                    theme: this.theme,
                    scenario,
                    scope: this.#scopeKey,
                    blocked: !!this.#opToken,
                  } satisfies AuthorizationView}
                ></casl-authorization>
                <casl-schema-seeds
                  data-active=${this._settingsTab === "Schema & Seeds"}
                  .view=${this.#schema.view(this._settingsTab === "Schema & Seeds", this.theme)}
                ></casl-schema-seeds>
              </casl-tabs>
            </div>
            ${this.#inspector.render(this._area === "Inspector")}
          </div>
          ${tools(
            this.#ready,
            () => this.#openDialog({ kind: "reset-session" }),
            () => void this.#download(),
          )}
        </main>
        ${modal(
          dialog?.kind,
          dialog && this.#dialogContent(dialog, dialogView),
          dialog?.kind === "restore-ability" ? this.#authorization?.restoreState.error ?? "" : this._dialogError,
          dialogView,
        )}
      </div>
    `;
  }
}

if (!customElements.get("casl-playground"))
  customElements.define("casl-playground", CaslPlayground);

declare global {
  interface DocumentEventMap {
    "casl-observe": CustomEvent<CaslObserveDetail>;
  }

  interface HTMLElementEventMap {
    "casl-observe": CustomEvent<CaslObserveDetail>;
  }

  interface WindowEventMap {
    "casl-observe": CustomEvent<CaslObserveDetail>;
  }

  interface HTMLElementTagNameMap {
    "casl-playground": CaslPlayground;
  }
}
