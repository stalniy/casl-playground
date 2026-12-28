import { ContextProvider } from "@lit/context";
import { LitElement, html, type PropertyValues } from "lit";
import { Ability, createMongoAbility, type AnyAbility } from "@casl/ability";
import { Client, readResponse, type RequestDraft, type Selection } from "../services/client";
import type {
  AbilityDefinition,
  EntitySchema,
  EntityTypeMetadata,
  ScenarioId,
  UserDirectory,
} from "../../app/domain";
import { defaultApiBase, persistenceHeader, type HttpTrace } from "../../app/protocol";
import { connectRuntime } from "../serviceWorker/register";
import { findScenario, scenarios } from "../../app/scenarios";
import { recordList } from "../pm-app/entity-records";
import { type ApplicationView } from "../pm-app/dynamic-application";
import "../pm-app/dynamic-application";
import { type SchemaSeedsContext } from "./schema-seeds";
import "./schema-seeds";
import "./settings-panel";
import "./playground-layout";
import { type SessionActionsView } from "./session-actions";
import "./session-actions";
import type { Area } from "./playground-layout";
import {
  type InspectorRequestEvent,
  type InspectorRefreshEvent,
} from "../request-inspector/request-inspector";
import "../request-inspector/request-inspector";
import { clientContext } from "../shared/client-context";
import { json } from "../shared/json";
import { type AuthorizationRequestEvent, type AuthorizationAppliedEvent, type AuthorizationView } from "./authorization";
import "./authorization";
import type { RuntimeState, Theme } from "./chrome";
import { theme } from "./theme";

export type CaslObserveDetail =
  | { event: "scenario-used"; scenario: ScenarioId }
  | { event: "scenario-modified"; scenario: ScenarioId; outcome: "success" | "error" }
  | { event: "schema-seeds-changed"; outcome: "success" | "error" }
  | { event: "request"; scenario: ScenarioId; operation: "compose" | "replay" };

export class CaslPlayground extends LitElement {
  static styles = theme;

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
    _entitySchema: { state: true },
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
  private _entitySchema: EntitySchema = { entities: [], rootEntityTypes: [] };
  #client = new Client(this.apiBase);
  readonly #clientContext = new ContextProvider(this, {
    context: clientContext,
    initialValue: this.#client,
  });

  #observedScenario?: ScenarioId;
  #approvedContextChange = false;

  readonly #instance = `embed-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`;
  #connection = 0;
  #load?: AbortController;
  #listeners?: AbortController;
  #online?: string;
  #loadedAbility?: { key: string; value: AnyAbility; rulesEvaluationError?: string };
  #schemaCurrent = false;
  #directoryCurrent = false;

  get #application() {
    return this.renderRoot.querySelector("casl-dynamic-application");
  }

  get #schema() {
    return this.renderRoot.querySelector("casl-schema-seeds");
  }

  get #sessionActions() {
    return this.renderRoot.querySelector("casl-session-actions");
  }

  get #inspector() {
    return this.renderRoot.querySelector("casl-request-inspector");
  }

  get #authorization() {
    return this.renderRoot.querySelector("casl-authorization");
  }

  get #abilityKey() {
    return json([this.#scopeKey, this.#user]);
  }

  #recordList() {
    const selection = this.#selection;
    return recordList((draft, operation, signal) =>
      this.#request(draft, operation, signal, selection));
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
    this.#application?.cancel();
    this.#online = undefined;
    this.#authorization?.cancel();
    this.#sessionActions?.cancel();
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
    const selectionChanged = scenarioChanged || sessionChanged || changed.has("identity");
    if (runtimeChanged || sessionChanged) this._persistenceWarning = false;
    if (runtimeChanged || sessionChanged || scenarioChanged) {
      this.#authorization?.invalidate();
    }
    if (selectionChanged || runtimeChanged) {
      this.#authorization?.cancel();
      this.#sessionActions?.cancel();
    }
    if (runtimeChanged || this.#connection === 0) {
      void this.#start();
    }
    else if (selectionChanged) {
      if (this.#ready) void this.#refresh(scenarioChanged || sessionChanged ? "context" : "identity");
      else if (this.#online && this._runtime === "starting") void this.#start();
    }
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
    this.#application?.cancel();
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
    this.#application?.beginRefresh(reason === "mutation");
    const controller = new AbortController();
    this.#load = controller;
    this._loading = true;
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
      const [entitySchema, policy] = await Promise.all([
        this.#schemaCurrent
          ? undefined
          : this.#request({ method: "GET", path: "/entity-schema" }, "read-entity-schema", controller.signal).then(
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
      const compareEntities = (a: EntityTypeMetadata, b: EntityTypeMetadata) => {
        const ai = defaults.indexOf(a.table),
          bi = defaults.indexOf(b.table);
        return (
          (ai < 0 ? defaults.length : ai) - (bi < 0 ? defaults.length : bi)
          || a.table.localeCompare(b.table)
        );
      };
      if (entitySchema) {
        this._entitySchema = {
          entities: [...entitySchema.entities].sort(compareEntities),
          rootEntityTypes: [...entitySchema.rootEntityTypes].sort(compareEntities),
        };
        this.#schema?.load(this.#databaseScopeKey, entitySchema);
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
      await this.#application?.refresh(this.#applicationView());
    }
    catch (error) {
      if (controller.signal.aborted) return;
      this.#application?.beginRefresh(false);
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

  #selectResponse(response: Response) {
    this.#inspector?.select(response.headers.get("x-request-id") ?? undefined);
  }

  async #authorizationApplied({ response, restore }: AuthorizationAppliedEvent["detail"]) {
    this.#selectResponse(response);
    if (restore) this.#authorization?.closeRestore();
    await this.#refresh();
  }

  async #entityRequest(draft: RequestDraft, operation: string) {
    const scope = this.#databaseScopeKey;
    const response = await this.#request(draft, operation);
    this.#selectResponse(response);
    await readResponse(response);
    if (scope === this.#databaseScopeKey && this.isConnected && this.#ready) {
      void this.#refresh("mutation");
    }
  }

  #applicationView(): ApplicationView {
    return {
      active: true,
      ...this._entitySchema,
      refreshing: this._loading,
      scope: json([this.#scopeKey, this.identity]),
      recordScope: json([this.#abilityKey, this.identity]),
      blocked: this.#rulesEvaluationError !== undefined,
      hasError: !!this._error,
      clearError: () => {
        this._error = "";
      },
      listRecords: this.#recordList(),
      users: this.#users,
      user: this.#user,
      ability: this.#ability,
      scenario: this.#scenario.id,
      busy: !this.#ready || this._loading,
      selectIdentity: (id) => {
        this.identity = id;
      },
      request: (draft, operation) => this.#entityRequest(draft, operation),
    };
  }

  #selectScenario(event: CustomEvent<ScenarioId>) {
    const id = event.detail;
    if (this.#scenario.id === id) return;
    if (!this.#confirmDiscard()) {
      event.preventDefault();
      return;
    }
    this.#approvedContextChange = true;
    this.scenario = id;
  }

  #retry = () => this.#start();

  #changeTheme(event: CustomEvent<Theme>) {
    this.theme = event.detail;
  }

  #changeArea(event: CustomEvent<Area>) {
    this.#emit("inspector", { interaction: "area", area: event.detail });
  }

  #updateView() {
    this.requestUpdate();
  }

  #requestAuthorization(event: AuthorizationRequestEvent) {
    const { draft, operation } = event.detail;
    event.response = this.#saveScenario(draft, operation);
  }

  #applyAuthorization(event: AuthorizationAppliedEvent) {
    event.completion = this.#authorizationApplied(event.detail);
  }

  #closeComposer() {
    this.#inspector?.closeComposer();
  }

  #requestInspector(event: InspectorRequestEvent) {
    const { draft, operation, selection } = event.detail;
    event.response = this.#request(draft, operation, undefined, selection);
  }

  #refreshInspector(event: InspectorRefreshEvent) {
    event.completion = this.#refresh();
  }

  #captureRequest(event: CustomEvent<HttpTrace>) {
    this.#emit("request", { trace: event.detail });
  }

  #inspectorInteraction(event: CustomEvent<Record<string, unknown>>) {
    this.#emit("inspector", event.detail);
  }

  render() {
    return html`
      <div class="shell">
        <casl-playground-layout .mode=${this.mode} .theme=${this.theme} .runtime=${this._runtime}
          .error=${this._error || this.#application?.error || ""} .rulesError=${this.#rulesEvaluationError}
          .persistenceWarning=${this._persistenceWarning} .retry=${this.#retry}
          @theme-change=${this.#changeTheme}
          @area-change=${this.#changeArea}>
          <casl-dynamic-application slot="application" .view=${this.#applicationView()}
            @records-error-change=${this.#updateView}></casl-dynamic-application>
          <casl-settings-panel slot="settings">
            <casl-authorization slot="authorization"
              @authorization-state-change=${this.#updateView}
              @authorization-request=${this.#requestAuthorization}
              @authorization-applied=${this.#applyAuthorization}
              @authorization-restore=${this.#closeComposer}
              @scenario-select=${this.#selectScenario}
              .view=${{
                active: true,
                ready: this.#ready,
                editorDeferred: this._runtime === "starting",
                ability: this.#ability,
                ...this._entitySchema,
                theme: this.theme,
                scenario: this.#scenario,
                scope: this.#scopeKey,
                blocked: !!this.#sessionActions?.busy,
              } satisfies AuthorizationView}></casl-authorization>
            <casl-schema-seeds slot="schema" .context=${{
              scope: () => this.#databaseScopeKey,
              theme: this.theme,
              request: (draft: RequestDraft, operation: string) => this.#request(draft, operation),
              applied: async (response: Response) => {
                this.#selectResponse(response);
                await this.#refresh("context");
              },
              observe: (outcome: "success" | "error") => this.#observe({ event: "schema-seeds-changed", outcome }),
            } satisfies SchemaSeedsContext}></casl-schema-seeds>
          </casl-settings-panel>
          <casl-request-inspector slot="inspector" .apiBase=${this.apiBase}
            .runtimeKey=${this.#connectionKey} .selection=${this.#selection} .ready=${this.#ready}
            .users=${this.#users}
            @inspector-request=${this.#requestInspector}
            @inspector-refresh=${this.#refreshInspector}
            @inspector-capture=${this.#captureRequest}
            @inspector-interaction=${this.#inspectorInteraction}
          ></casl-request-inspector>
          <casl-session-actions slot="tools" @session-actions-change=${this.#updateView}
            .view=${{
              ready: this.#ready,
              blocked: !!this.#authorization?.busy,
              request: (draft: RequestDraft, operation: string) => this.#request(draft, operation),
              selectResponse: (response: Response) => this.#selectResponse(response),
              reset: async () => {
                this.#schema?.reset();
                await this.#refresh();
              },
              reportError: (message: string) => {
                this._error = message;
              },
              beforeOpen: () => this.#inspector?.closeComposer(),
            } satisfies SessionActionsView}></casl-session-actions>
        </casl-playground-layout>
      </div>`;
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
