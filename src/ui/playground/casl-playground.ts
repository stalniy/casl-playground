import { ContextProvider } from "@lit/context";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { Ability, createMongoAbility, type AnyAbility } from "@casl/ability";
import { Client, endpoint, readResponse, type RequestDraft, type Selection } from "../services/client";
import type {
  AbilityDefinition,
  EntitySchema,
  EntityType,
  Row,
  ScenarioId,
  UserDirectory,
} from "../../app/domain";
import { defaultApiBase, persistenceHeader, type HttpTrace } from "../../app/protocol";
import { connectRuntime } from "../serviceWorker/register";
import { findScenario, scenarios } from "../../app/scenarios";
import "../pm-app/dynamic-app";
import { loadTabRecords } from "../pm-app/references";
import "../shared/tabs";
import "./schema-seeds";
import "./header";
import { SchemaDrafts } from "./schema-drafts";
import {
  type InspectorRequestEvent,
  type InspectorRefreshEvent,
} from "../request-inspector/request-inspector";
import "../request-inspector/request-inspector";
import { downloadResponse } from "../shared/download-response";
import { sharedStyles, panelStyles, dialogStyles } from "../shared/styles";
import { clientContext } from "../shared/client-context";
import { json } from "../shared/json";
import { type AuthorizationRequestEvent, type AuthorizationAppliedEvent, type AuthorizationView } from "./authorization";
import "./authorization";
import { tools, type RuntimeState, type Theme } from "./chrome";
import { confirmation, modal, syncDialog, type DialogActions, type DialogContent } from "./dialog";
import { playgroundStyle } from "./playground-style";
import { theme } from "./theme";

type Area = "Application" | "Settings" | "Inspector";
type Dialog =
  | { kind: "reset-session" }
  | { kind: "restore-ability" };

export type CaslObserveDetail =
  | { event: "scenario-used"; scenario: ScenarioId }
  | { event: "scenario-modified"; scenario: ScenarioId; outcome: "success" | "error" }
  | { event: "schema-seeds-changed"; outcome: "success" | "error" }
  | { event: "request"; scenario: ScenarioId; operation: "compose" | "replay" };

export class CaslPlayground extends LitElement {
  static styles = [
    theme,
    sharedStyles,
    panelStyles,
    dialogStyles,
    playgroundStyle,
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
    _persistenceWarning: { state: true },
    _loading: { state: true },
    _directory: { state: true },
    _area: { state: true },
    _entitySchema: { state: true },
    _recordSnapshot: { state: true },
    _selectedEntity: { state: true },
    _tabLoading: { state: true },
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
  private _persistenceWarning = false;
  private _loading = true;
  private _directory?: { scope: string; data: UserDirectory };
  private _area: Area = "Application";
  private _settingsTab: "Authorization" | "Schema & Seeds" = "Authorization";
  private _entitySchema: EntitySchema = { entities: [], rootEntityTypes: [] };
  private _recordSnapshot?: { key: string; records: Record<string, Row[]> };
  private _selectedEntity = "";
  private _tabLoading = false;
  readonly #schema = new SchemaDrafts({
    scope: () => this.#databaseScopeKey,
    observe: outcome => this.#observe({ event: "schema-seeds-changed", outcome }),
    request: (draft, operation) => this.#request(draft, operation),
    applied: async (response, sessionId) => {
      this.#switchSession(sessionId, response);
    },
    update: () => this.requestUpdate(),
  });

  #client = new Client(this.apiBase);
  readonly #clientContext = new ContextProvider(this, {
    context: clientContext,
    initialValue: this.#client,
  });

  #observedScenario?: ScenarioId;
  #approvedContextChange = false;
  #rotatedSession?: { id: string; persistenceFailed: boolean };
  private _dialog?: Dialog;
  private _dialogBusy = false;
  private _dialogError = "";

  readonly #instance = `embed-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`;
  #connection = 0;
  #load?: AbortController;
  #tabLoad?: AbortController;
  #opToken?: symbol;
  #listeners?: AbortController;
  #online?: string;
  #loadedAbility?: { key: string; value: AnyAbility; rulesEvaluationError?: string };
  #schemaCurrent = false;
  #directoryCurrent = false;

  get #inspector() {
    return this.renderRoot.querySelector("casl-request-inspector");
  }

  get #authorization() {
    return this.renderRoot.querySelector("casl-authorization");
  }

  get #abilityKey() {
    return json([this.#scopeKey, this.#user]);
  }

  #recordScope(table: string) {
    return json([this.#abilityKey, this.identity, table]);
  }

  get #ability() {
    if (this.#loadedAbility?.key === this.#abilityKey) return this.#loadedAbility.value;
    return this.#scenario.id === "claims" ? new Ability<string>() : createMongoAbility();
  }

  get #rulesEvaluationError() {
    return this.#loadedAbility?.key === this.#abilityKey
      ? this.#loadedAbility.rulesEvaluationError
      : undefined;
  }

  get #scenario() {
    return findScenario(this.scenario) ?? findScenario("abac") ?? scenarios[0];
  }

  get #directory() {
    return this._directory?.scope === this.#scopeKey ? this._directory.data : undefined;
  }

  get #users() {
    return this.#directory?.users ?? [];
  }

  get #user() {
    return this.#users.find(user => user.id === this.identity) ?? this.#users[0];
  }

  get #selection() {
    return {
      scenario: this.#scenario.id,
      identity: this.#user?.id ?? this.identity,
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
    navigator.serviceWorker?.addEventListener("controllerchange", this.#controllerChanged, {
      signal: this.#listeners.signal,
    });
    if (this.hasUpdated) void this.#start();
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#load?.abort();
    this.#tabLoad?.abort();
    this.#online = undefined;
    this.#opToken = undefined;
    this._dialogBusy = false;
    this.#authorization?.cancel();
    this.#closeDialog();
    this.renderRoot.querySelector("dialog")?.close();
    this.#connection++;
    super.disconnectedCallback();
  }

  protected willUpdate(changed: PropertyValues<this>) {
    if (changed.has("apiBase")) {
      this.#client = new Client(this.apiBase);
      this.#clientContext.setValue(this.#client);
    }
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
    if (this.#observedScenario !== this.#scenario.id) {
      this.#observedScenario = this.#scenario.id;
      this.#observe({ event: "scenario-used", scenario: this.#scenario.id });
    }
    if (sessionChanged) this.#emit("session-change");
    const selectionChanged = scenarioChanged || sessionChanged || changed.has("identity");
    if (runtimeChanged || sessionChanged) {
      this._persistenceWarning = this.#rotatedSession?.id === this.session
        && !!this.#rotatedSession?.persistenceFailed;
      this.#rotatedSession = undefined;
    }
    if (runtimeChanged || sessionChanged || scenarioChanged) {
      this.#authorization?.invalidate();
    }
    if (selectionChanged || runtimeChanged) {
      this.#opToken = undefined;
      this._dialogBusy = false;
      this.#authorization?.cancel();
      this.#closeDialog();
    }
    if (runtimeChanged || this.#connection === 0) {
      void this.#start();
    }
    else if (selectionChanged) {
      if (this.#ready) void this.#refresh(scenarioChanged || sessionChanged ? "context" : "identity");
      else if (this.#online && this._runtime === "starting") void this.#start();
    }
    syncDialog(this.renderRoot, !!this._dialog);
  }

  #openDialog(dialog: Dialog) {
    this.#inspector?.closeComposer();
    this._dialogError = "";
    this._dialog = dialog;
  }

  #closeDialog() {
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

  #observe(detail: CaslObserveDetail) {
    this.dispatchEvent(
      new CustomEvent<CaslObserveDetail>("casl-observe", {
        bubbles: true,
        composed: true,
        detail,
      }),
    );
  }

  #controllerChanged = () => {
    if (this.#online) void this.#start();
  };

  async #start() {
    const sequence = ++this.#connection;
    const key = this.#connectionKey;
    this.#online = undefined;
    this.#load?.abort();
    this.#tabLoad?.abort();
    this._runtime = "starting";
    this._error = "";
    this._loading = true;
    try {
      await connectRuntime({
        apiBase: this.apiBase,
        workerUrl: this.workerUrl,
        workerScope: this.workerScope,
        session: this.#selection.session,
      });
      if (sequence !== this.#connection || key !== this.#connectionKey) return;
      this.#online = key;
      await this.#refresh("context", sequence);
      if (sequence !== this.#connection) return;
      this._runtime = "ready";
      this.#emit("ready", { scenario: this.#scenario.id });
    }
    catch (error) {
      if (sequence !== this.#connection) return;
      this._runtime = "error";
      this._loading = false;
      this._error = error instanceof Error ? error.message : String(error);
      this.#emit("runtime-error", { message: this._error });
    }
  }

  async #request(
    draft: RequestDraft,
    operation: string,
    signal?: AbortSignal,
    selection: Selection = this.#selection,
  ) {
    if (operation === "compose" || operation === "replay")
      this.#observe({ event: "request", operation, scenario: selection.scenario });
    const scope = this.#databaseScopeKey;
    const response = await this.#client.fetch(
      selection,
      {
        ...draft,
        headers: { ...draft.headers, "x-playground-operation": operation },
      },
      signal,
    );
    const persistence = response.headers.get(persistenceHeader);
    if (
      persistence
      && scope === this.#databaseScopeKey
      && selection.session === this.#selection.session
    ) {
      this._persistenceWarning = persistence === "failed";
    }
    return response;
  }

  async #saveScenario(draft: RequestDraft, operation: string) {
    if (operation !== "save-ability") return this.#request(draft, operation);
    const selection = this.#selection;
    let response: Response;
    try {
      response = await this.#request(draft, operation, undefined, selection);
    }
    catch (error) {
      this.#observe({ event: "scenario-modified", scenario: selection.scenario, outcome: "error" });
      throw error;
    }
    this.#observe({
      event: "scenario-modified",
      scenario: selection.scenario,
      outcome: response.ok ? "success" : "error",
    });
    return response;
  }

  async #refresh(
    reason: "context" | "identity" | "mutation" | "reload" = "reload",
    connecting?: number,
  ) {
    this.#load?.abort();
    this.#tabLoad?.abort();
    const controller = new AbortController();
    this.#load = controller;
    this._loading = true;
    this._tabLoading = false;
    if (reason !== "mutation") this._recordSnapshot = undefined;
    if (reason !== "identity") this.#directoryCurrent = false;
    if (reason === "context" || reason === "reload") this.#schemaCurrent = false;
    if (reason === "context") {
      this._entitySchema = { entities: [], rootEntityTypes: [] };
    }
    this._error = "";
    try {
      const scope = this.#scopeKey;
      const identity = this.identity;

      if (!this.#directoryCurrent || !this.#directory) {
        const directory = await this.#listUsers(this.#selection, controller.signal);
        if (controller.signal.aborted || scope !== this.#scopeKey) return;
        this._directory = { scope, data: directory };
        this.#directoryCurrent = true;
      }
      const abilityKey = this.#abilityKey;
      const [model, policy] = await Promise.all([
        this.#schemaCurrent
          ? undefined
          : this.#request({ method: "GET", path: "/model" }, "read-model", controller.signal).then(
              readResponse<EntitySchema & { sql: string; readonlySql: string; seeds: string }>,
            ),
        this.#request(
          { method: "GET", path: "/ability" },
          "read-ability",
          controller.signal,
        ).then(readResponse<AbilityDefinition>),
      ]);
      if (controller.signal.aborted || scope !== this.#scopeKey || identity !== this.identity) {
        return;
      }
      const defaults = [
        "projects",
        "workspaces",
        "users",
        "project_memberships",
        "workspace_memberships",
      ];
      const compareEntities = (a: EntityType, b: EntityType) => {
        const ai = defaults.indexOf(a.table),
          bi = defaults.indexOf(b.table);
        return (
          (ai < 0 ? defaults.length : ai) - (bi < 0 ? defaults.length : bi)
          || a.table.localeCompare(b.table)
        );
      };
      if (model) {
        this._entitySchema = {
          entities: [...model.entities].sort(compareEntities),
          rootEntityTypes: [...model.rootEntityTypes].sort(compareEntities),
        };
        this.#schema.load(this.#databaseScopeKey, model);
        this.#schemaCurrent = true;
      }
      this.#loadedAbility = {
        key: abilityKey,
        value: this.#scenario.id === "claims"
          ? new Ability<string>(policy.rules)
          : createMongoAbility(policy.rules),
        rulesEvaluationError: policy.rulesEvaluationError,
      };
      this.#authorization?.load(scope, policy);
      const selected = this._entitySchema.rootEntityTypes.find(
        entity => entity.table === this._selectedEntity,
      ) ?? this._entitySchema.rootEntityTypes[0];
      this._selectedEntity = selected?.table ?? "";
      if (selected) await this.#loadTab(selected);
    }
    catch (error) {
      if (controller.signal.aborted) return;
      this._recordSnapshot = undefined;
      if (connecting !== undefined) throw error;
      this._error = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (!controller.signal.aborted) this._loading = false;
    }
  }

  #listRecords(
    entity: EntityType,
    filters: URLSearchParams | undefined,
    signal: AbortSignal,
    selection: Selection,
  ) {
    const query = filters ? `?${filters}` : "";
    return this.#request(
      { method: "GET", path: `/entities/${entity.table}${query}` },
      `list-${entity.name}`,
      signal,
      selection,
    ).then(readResponse<Row[]>);
  }

  async #loadTab(entity: EntityType) {
    this.#tabLoad?.abort();
    if (this.#rulesEvaluationError !== undefined) {
      this._recordSnapshot = undefined;
      return;
    }
    const controller = new AbortController();
    this.#tabLoad = controller;
    const selection = this.#selection;
    const key = this.#recordScope(entity.table);
    this._tabLoading = true;
    try {
      const records = await loadTabRecords(this._entitySchema, entity, (target, filters) =>
        this.#listRecords(target, filters, controller.signal, selection));
      if (!controller.signal.aborted && key === this.#recordScope(this._selectedEntity)) {
        this._recordSnapshot = { key, records };
      }
    }
    catch (error) {
      if (!controller.signal.aborted) throw error;
    }
    finally {
      if (!controller.signal.aborted) this._tabLoading = false;
    }
  }

  async #selectEntity(table: string) {
    if (this._loading || (table === this._selectedEntity && !this._error)) return;
    const entity = this._entitySchema.rootEntityTypes.find(item => item.table === table);
    if (!entity) return;
    this._selectedEntity = table;
    this._recordSnapshot = undefined;
    this._error = "";
    try {
      await this.#loadTab(entity);
    }
    catch (error) {
      this._error = error instanceof Error ? error.message : String(error);
    }
  }

  #listUsers(selection: Selection, signal?: AbortSignal) {
    return this.#request({ method: "GET", path: "/users" }, "list-users", signal, selection).then(
      readResponse<UserDirectory>,
    );
  }

  #switchSession(sessionId: string, response: Response) {
    this.#approvedContextChange = true;
    this.#rotatedSession = {
      id: sessionId,
      persistenceFailed: response.headers.get(persistenceHeader) === "failed",
    };
    this.session = sessionId;
  }

  async #inspectorRequest(draft: RequestDraft, operation: string, selection: Selection) {
    const scope = this.#databaseScopeKey;
    const path = endpoint(this.apiBase, draft.path).pathname.slice(this.apiBase.replace(/\/+$/, "").length);
    const response = await this.#request(draft, operation, undefined, selection);
    if (response.ok && ((draft.method === "PUT" && path === "/model")
      || (draft.method === "POST" && path === "/reset-all"))) {
      const { sessionId } = await readResponse<{ sessionId: string }>(response.clone());
      if (
        scope === this.#databaseScopeKey
        && selection.session === this.#selection.session
        && this.isConnected
      ) {
        this.#switchSession(sessionId, response);
      }
    }
    return response;
  }

  async #resetSession() {
    if (!this.#ready || this.#opToken || this.#authorization?.busy) return;
    const op = Symbol();
    this.#opToken = op;
    this._dialogBusy = true;
    this._dialogError = "";
    try {
      const response = await this.#request({ method: "POST", path: "/reset-all" }, "reset-all");
      const { sessionId } = await readResponse<{ sessionId: string }>(response);
      if (this.#opToken !== op || !this.isConnected) return;
      this.#schema.reset();
      this.#switchSession(sessionId, response);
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

  async #download() {
    try {
      await downloadResponse(
        await this.#request({ method: "GET", path: "/database" }, "download"),
      );
    }
    catch (error) {
      this._error = error instanceof Error ? error.message : String(error);
    }
  }

  async #authorizationApplied({ response, restore }: AuthorizationAppliedEvent["detail"]) {
    this.#inspector?.select(response.headers.get("x-request-id") ?? undefined);
    if (restore) this.#closeDialog();
    await this.#refresh();
  }

  async #entityRequest(draft: RequestDraft, operation: string) {
    const scope = this.#databaseScopeKey;
    const response = await this.#request(draft, operation);
    if (scope === this.#databaseScopeKey) {
      this.#inspector?.select(response.headers.get("x-request-id") ?? undefined);
    }
    await readResponse(response);
    if (scope === this.#databaseScopeKey && this.isConnected && this.#ready) {
      void this.#refresh("mutation");
    }
  }

  #dialogContent(dialog: Dialog, view: DialogActions): DialogContent {
    switch (dialog.kind) {
      case "reset-session": {
        return {
          title: "Reset session?",
          confirm: true,
          body: confirmation(
            view,
            "Start a new session with the default schema, seed data, and policies.",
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
    const rulesEvaluationError = this.#rulesEvaluationError;
    const selection = this.#selection;
    const snapshot = this._recordSnapshot;
    const records = snapshot?.key === this.#recordScope(this._selectedEntity)
      ? snapshot.records
      : {};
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
                  ? html`<button class="btn" @click=${() => this.#start()}>Retry</button>`
                  : nothing}
              </div>
              `
            : nothing}
          ${rulesEvaluationError !== undefined
            ? html`<div class="error group result" role="alert">
                Unable to evaluate ability rules. ${rulesEvaluationError}
              </div>`
            : nothing}
          ${this._persistenceWarning
            ? html`<div class="error group result" role="alert">
                IndexedDB persistence failed. Changes are kept in memory and may be lost when the Service Worker restarts.
              </div>`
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
                ...this._entitySchema,
                records,
                selected: this._selectedEntity,
                selectEntity: (table: string) => this.#selectEntity(table),
                loading: this._loading || this._tabLoading,
                refreshing: this._loading,
                scope: json([this.#scopeKey, this.identity]),
                listRecords: (
                  entity: EntityType,
                  filters: URLSearchParams | undefined,
                  signal: AbortSignal,
                ) => this.#listRecords(entity, filters, signal, selection),
                users: this.#users,
                user,
                ability,
                scenario: scenario.id,
                busy: !this.#ready || this._loading || this._tabLoading,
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
                    event.response = this.#saveScenario(draft, operation);
                  }}
                  @authorization-applied=${(event: AuthorizationAppliedEvent) => {
                    event.completion = this.#authorizationApplied(event.detail);
                  }}
                  @authorization-restore=${() => this.#openDialog({ kind: "restore-ability" })}
                  @scenario-select=${(event: CustomEvent<ScenarioId>) => {
                    const id = event.detail;
                    if (this.#scenario.id === id) return;
                    if (!this.#confirmDiscard()) {
                      event.preventDefault();
                      return;
                    }
                    this.#approvedContextChange = true;
                    this.scenario = id;
                  }}
                  .view=${{
                    active: this._settingsTab === "Authorization",
                    ready: this.#ready,
                    editorDeferred: this._runtime === "starting",
                    ability,
                    ...this._entitySchema,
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
            <casl-request-inspector
              data-active=${this._area === "Inspector"}
              .apiBase=${this.apiBase}
              .runtimeKey=${this.#connectionKey}
              .selection=${this.#selection}
              .ready=${this.#ready}
              .users=${this.#users}
              @inspector-request=${(event: InspectorRequestEvent) => {
                const { draft, operation, selection } = event.detail;
                event.response = this.#inspectorRequest(draft, operation, selection);
              }}
              @inspector-refresh=${(event: InspectorRefreshEvent) => {
                event.completion = this.#refresh();
              }}
              @inspector-capture=${(event: CustomEvent<HttpTrace>) =>
                this.#emit("request", { trace: event.detail })}
              @inspector-interaction=${(event: CustomEvent<Record<string, unknown>>) =>
                this.#emit("inspector", event.detail)}
            ></casl-request-inspector>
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
