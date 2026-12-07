import { LitElement, html, nothing, type PropertyValues } from 'lit';
import { execute, readResponse, type RequestDraft, type Selection } from '../../app/client';
import type { Action, Project, RelationshipMode, ResourceType, Role, ScenarioId, UserDirectory, Workspace } from '../../app/domain';
import { inspectAbility } from '../../auth/enforcement';
import type { HttpTrace } from '../../inspector/types';
import { defaultApiBase, traceMessage } from '../../runtime/protocol';
import { connectRuntime } from '../../runtime/register';
import { findScenario, scenarios } from '../../scenarios';
import { appDialog } from '../pm-app/dialogs';
import { pmApp } from '../pm-app/pm-app';
import { pmAppStyles } from '../pm-app/styles';
import type { AppDialog, AppOperation, Resource } from '../pm-app/types';
import { WorkspaceProjects } from '../pm-app/workspace-projects';
import { RequestInspector, type ComposerDialog, type ComposerOperation, type InspectorObservation } from '../request-inspector/controller';
import { requestInspectorStyles } from '../request-inspector/styles';
import { json } from '../shared/json';
import { abilityDialog } from './ability-dialog';
import { AbilityPolicy } from './ability-policy';
import { authorization } from './authorization';
import { authorizationStyle } from './authorization-style';
import { header, scenarioPicker, tools, type ResetOperation, type RuntimeState, type Theme } from './chrome';
import { confirmation, modal, syncDialog, type DialogActions, type DialogContent } from './dialog';
import { playgroundStyle } from './playground-style';
import { abilitySource } from './source';
import { transitionTab } from './tab-motion';
import { theme } from './theme';

type Area = 'Application' | 'Authorization' | 'Inspector';
type RequestOperation = AppOperation | ResetOperation | 'save-ability' | 'restore-ability' | ComposerOperation | 'download';
type Dialog = AppDialog | ComposerDialog | { kind: 'reset'; operation: ResetOperation } | { kind: 'ability' | 'restore-ability' };

type Observation =
  | { action: 'runtime'; outcome: 'ready' | 'error' }
  | { action: 'scenario-change' | 'relationship-mode-change' }
  | { action: 'identity-change'; role: Role }
  | { action: 'area-change'; area: Area }
  | { action: 'workspace-filter'; scope: 'all' | 'workspace' }
  | { action: 'resource-inspect'; resourceType: ResourceType }
  | { action: 'authorization-detail'; detail: 'rules' | 'attributes' }
  | { action: 'inspector'; interaction: InspectorObservation }
  | { action: 'dialog-open'; dialog: Exclude<Dialog['kind'], 'record'> | 'replay' }
  | { action: 'dialog-open'; dialog: 'record'; resourceType: ResourceType; intent: 'create' | 'update' | 'delete' }
  | ({ action: 'request'; operation: RequestOperation } & (
    { outcome: 'success' | 'http-error'; status: number } | { outcome: 'error' | 'invalid' }
  ));

export type CaslObserveDetail = Observation & Pick<Selection, 'scenario' | 'relationships'>;

export class CaslPlayground extends LitElement {
  static styles = [theme, playgroundStyle, pmAppStyles, requestInspectorStyles, authorizationStyle];
  static properties = {
    scenario: { reflect: true, useDefault: true }, mode: { reflect: true, useDefault: true }, theme: { reflect: true, useDefault: true },
    session: { type: String }, apiBase: { attribute: 'api-base', useDefault: true },
    workerUrl: { attribute: 'worker-url' }, workerScope: { attribute: 'worker-scope' },
    identity: { reflect: true, useDefault: true }, relationships: { reflect: true, useDefault: true },
    _runtime: { state: true }, _error: { state: true }, _loading: { state: true },
    _projects: { state: true }, _workspaces: { state: true }, _directory: { state: true }, _area: { state: true },
    _abilitySource: { state: true }, _abilityDraft: { state: true }, _abilityStatus: { state: true },
    _resource: { state: true },
    _dialog: { state: true }, _dialogBusy: { state: true }, _dialogError: { state: true },
  };

  scenario: ScenarioId = 'abac';
  mode: 'full' | 'compact' = 'full';
  theme: Theme = 'auto';
  session?: string;
  apiBase = defaultApiBase;
  workerUrl?: string;
  workerScope?: string;
  identity = 'alice';
  relationships: RelationshipMode = 'denormalized';

  private _runtime: RuntimeState = 'starting';
  private _error = '';
  private _loading = true;
  private _projects: Project[] = [];
  private _workspaces: Workspace[] = [];
  private _directory?: { scope: string; data: UserDirectory };
  private _area: Area = 'Application';
  private _abilitySource: string | null = null;
  private _abilityDraft = '';
  private _abilityStatus = '';
  private _resource?: Resource;
  private _dialog?: Dialog;
  private _dialogBusy = false;
  private _dialogError = '';

  readonly #instance = `embed-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`;
  #connection = 0;
  #load?: AbortController;
  #opToken?: symbol;
  #listeners?: AbortController;
  #online?: string;
  #policyContext?: string;
  readonly #ability = new AbilityPolicy();
  readonly #workspace = new WorkspaceProjects(
    (workspaceId, signal) => {
      const query = new URLSearchParams({ workspaceId });
      return this.#request({ method: 'GET', path: `/projects?${query}` }, 'list-projects', signal).then(readResponse<Project[]>);
    },
    () => this.requestUpdate(),
  );
  readonly #inspector = new RequestInspector({
    apiBase: () => this.apiBase.replace(/\/+$/, ''),
    selection: () => this.#selection,
    ready: () => this.#ready,
    update: () => this.requestUpdate(),
    emit: detail => this.#emit('inspector', detail),
    observe: interaction => this.#observe({ action: 'inspector', interaction }),
    transitionDetail: change => this.#tab('.request-content', change),
    composer: () => this._dialog?.kind === 'composer' ? this._dialog : undefined,
    openComposer: dialog => this.#openDialog(dialog),
    updateComposer: dialog => { this._dialog = dialog; },
    closeComposer: () => this.#closeDialog(),
    setError: message => { this._dialogError = message; },
    invalid: (operation, selection) => this.#observe({ action: 'request', operation, outcome: 'invalid' }, selection),
    listUsers: selection => this.#listUsers(selection).then(directory => directory.users),
    send: (draft, operation, selection) => this.#observedRequest(draft, operation, selection),
    refresh: () => this.#refresh(),
    download: response => this.#downloadResponse(response),
  });

  get #scenario() { return findScenario(this.scenario) ?? scenarios[3]; }
  get #directory() { return this._directory?.scope === this.#scopeKey ? this._directory.data : undefined; }
  get #users() { return this.#directory?.users ?? this.#scenario.seed.identities; }
  get #user() { return this.#users.find(user => user.id === this.identity) ?? this.#users[0]; }
  get #selection() {
    return { scenario: this.#scenario.id, identity: this.#user.id, session: this.session ?? this.#instance,
      relationships: this.relationships === 'sql' ? 'sql' : 'denormalized' } as const;
  }
  get #scopeKey() { return json([this.#connectionKey, this.session ?? this.#instance, this.#scenario.id]); }
  get #appliedSource() { return this.#scopeKey === this.#policyContext ? this._abilitySource : null; }
  get #connectionKey() { return json([this.apiBase, this.workerUrl, this.workerScope]); }
  get #ready() { return this._runtime === 'ready'; }

  connectedCallback() {
    super.connectedCallback();
    this.#listeners = new AbortController();
    navigator.serviceWorker?.addEventListener('message', this.#receive, { signal: this.#listeners.signal });
    navigator.serviceWorker?.addEventListener('controllerchange', this.#controllerChanged, { signal: this.#listeners.signal });
    if (this.hasUpdated) void this.#start();
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#load?.abort();
    this.#workspace.cancel();
    this.#online = undefined;
    this.#opToken = undefined;
    this.#inspector.cancelSend();
    this._dialogBusy = false;
    this.#closeDialog();
    this.renderRoot.querySelector('dialog')?.close();
    this.#connection++;
    super.disconnectedCallback();
  }

  protected updated(changed: PropertyValues<this>) {
    if (!this.isConnected) return;
    if (changed.has('scenario') && changed.get('scenario') !== undefined) this.#emit('scenario-change', { scenario: this.#scenario.id });
    if (changed.has('identity') && changed.get('identity') !== undefined) this.#emit('identity-change', { identity: this.#user });
    if (changed.has('relationships') && changed.get('relationships') !== undefined) {
      this.#emit('relationship-mode-change', { relationships: this.#selection.relationships });
    }
    const runtimeChanged = (['apiBase', 'workerUrl', 'workerScope'] as const).some(key => changed.has(key));
    const selectionChanged = (['scenario', 'identity', 'relationships', 'session'] as const).some(key => changed.has(key));
    if (runtimeChanged || changed.has('session') || changed.has('scenario')) {
      this._abilitySource = null;
      this._abilityStatus = '';
    }
    if (selectionChanged || runtimeChanged) {
      this.#opToken = undefined;
      this._dialogBusy = false;
      this.#closeDialog();
    }
    if (selectionChanged) {
      this.#inspector.selectionChanged();
      this._resource = undefined;
      if (changed.has('session')) this.#inspector.clear();
    }
    if (runtimeChanged || this.#connection === 0) {
      if (this.#connection !== 0) this.#inspector.clear();
      void this.#start();
    } else if (selectionChanged) {
      if (this.#ready) void this.#refresh(true);
      else if (this.#online && this._runtime === 'starting') void this.#start();
    }
    syncDialog(this.renderRoot, !!this._dialog);
  }

  #openDialog(dialog: Dialog) {
    this._dialogError = '';
    this._dialog = dialog;
    if (dialog.kind === 'composer') this.#emit('inspector', { interaction: 'composer', open: true });
    if (dialog.kind === 'record') {
      const { record, remove, type } = dialog.editor;
      this.#observe({
        action: 'dialog-open', dialog: 'record', resourceType: type,
        intent: remove ? 'delete' : record ? 'update' : 'create',
      });
    } else if (dialog.kind === 'composer' && dialog.replay) {
      this.#observe({ action: 'dialog-open', dialog: 'replay' }, dialog.replay.selection);
    } else {
      this.#observe({ action: 'dialog-open', dialog: dialog.kind });
    }
  }

  #closeDialog() {
    if (this._dialog?.kind === 'composer') this.#emit('inspector', { interaction: 'composer', open: false });
    this._dialog = undefined;
    this._dialogError = '';
  }

  #dismissDialog(event?: Event) {
    event?.preventDefault();
    if (!this._dialogBusy) this.#closeDialog();
  }

  #emit(name: string, value: Record<string, unknown> = {}) {
    this.dispatchEvent(new CustomEvent(`casl-${name}`, {
      bubbles: true, composed: true, detail: { session: this.#selection.session, ...value },
    }));
  }

  #observe(observation: Observation, { scenario, relationships } = this.#selection) {
    this.dispatchEvent(new CustomEvent<CaslObserveDetail>('casl-observe', {
      bubbles: true, composed: true, detail: { scenario, relationships, ...observation },
    }));
  }

  #receive = (event: MessageEvent) => {
    if (event.data?.type !== traceMessage) return;
    const trace = event.data.trace as HttpTrace;
    if (this.#inspector.capture(trace)) this.#emit('request', { trace });
  };

  #controllerChanged = () => {
    if (this.#online) void this.#start();
  };

  async #start() {
    const sequence = ++this.#connection;
    const key = this.#connectionKey;
    this.#online = undefined;
    this.#load?.abort();
    this._runtime = 'starting';
    this._error = '';
    this._loading = true;
    try {
      await connectRuntime({ apiBase: this.apiBase, workerUrl: this.workerUrl, workerScope: this.workerScope });
      if (sequence !== this.#connection || key !== this.#connectionKey) return;
      this.#online = key;
      await this.#refresh(true, sequence);
      if (sequence !== this.#connection) return;
      this._runtime = 'ready';
      this.#emit('ready', { scenario: this.#scenario.id });
      this.#observe({ action: 'runtime', outcome: 'ready' });
    } catch (error) {
      if (sequence !== this.#connection) return;
      this._runtime = 'error';
      this._loading = false;
      this._error = error instanceof Error ? error.message : String(error);
      this.#observe({ action: 'runtime', outcome: 'error' });
    }
  }

  async #request(draft: RequestDraft, operation: string, signal?: AbortSignal, selection: Selection = this.#selection) {
    // The operation label travels with the actual request and is visible in the inspector.
    return execute(this.apiBase, selection, {
      ...draft, headers: { ...draft.headers, 'x-playground-operation': operation },
    }, signal, id => this.#inspector.track(id));
  }

  async #observedRequest(draft: RequestDraft, operation: RequestOperation, selection = this.#selection) {
    let response: Response;
    try {
      response = await this.#request(draft, operation, undefined, selection);
    } catch (error) {
      this.#observe({ action: 'request', operation, outcome: 'error' }, selection);
      throw error;
    }
    this.#observe({
      action: 'request', operation, outcome: response.ok ? 'success' : 'http-error', status: response.status,
    }, selection);
    return response;
  }

  async #refresh(clear = false, connecting?: number) {
    this.#load?.abort();
    const controller = new AbortController();
    this.#load = controller;
    if (clear) {
      this.#workspace.select('');
      this._projects = [];
      this._workspaces = [];
      this._loading = true;
    }
    this._error = '';
    try {
      const scope = this.#scopeKey;
      // The seed identity still exists after a reset, even when the last selected user was removed.
      const directory = await this.#listUsers({
        ...this.#selection, identity: this.#scenario.seed.identities[0].id,
      }, controller.signal);
      if (controller.signal.aborted || scope !== this.#scopeKey) return;
      this._directory = { scope, data: directory };
      const [projects, workspaces, policy] = await Promise.all([
        this.#request({ method: 'GET', path: '/projects' }, 'list-projects', controller.signal).then(readResponse<Project[]>),
        this.#request({ method: 'GET', path: '/workspaces' }, 'list-workspaces', controller.signal).then(readResponse<Workspace[]>),
        this.#request({ method: 'GET', path: '/ability' }, 'read-ability', controller.signal).then(readResponse<{ source: string | null }>),
      ]);
      if (controller.signal.aborted || scope !== this.#scopeKey) return;
      this._projects = projects;
      this._workspaces = workspaces;
      this.#policyContext = scope;
      this._abilitySource = policy.source === null ? null : abilitySource(this.#scenario.id, policy.source);
      if (workspaces.some(workspace => workspace.id === this.#workspace.id)) {
        await this.#workspace.load();
      } else {
        this.#workspace.select('');
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (connecting !== undefined) throw error;
      this._error = error instanceof Error ? error.message : String(error);
    } finally {
      if (!controller.signal.aborted) this._loading = false;
    }
  }

  #listUsers(selection: Selection, signal?: AbortSignal) {
    return this.#request({ method: 'GET', path: '/users' }, 'list-users', signal, selection).then(readResponse<UserDirectory>);
  }

  #selectWorkspace(id: string) {
    if (!this.#ready) return;
    const workspace = this._workspaces.find(row => row.id === id);
    if (id && !workspace) return;
    if (workspace) this.#inspectResource('Workspace', workspace);
    else this._resource = undefined;
    if (this.#workspace.id === id) return;
    this.#workspace.select(id);
    this.#observe({ action: 'workspace-filter', scope: workspace ? 'workspace' : 'all' });
    if (workspace) {
      void this.#workspace.load();
    } else {
      void this.#refresh();
    }
  }

  async #mutate(draft: RequestDraft, operation: RequestOperation) {
    if (!this.#ready || this.#opToken) return;
    const op = Symbol();
    this.#opToken = op;
    this._dialogBusy = true;
    this._dialogError = '';
    try {
      const response = await this.#observedRequest(draft, operation);
      if (this.#opToken === op) {
        this.#inspector.select(response.headers.get('x-request-id') ?? undefined);
      }
      await readResponse(response);
      if (this.#opToken !== op || !this.isConnected) return;
      await this.#refresh();
      if (this.#opToken === op) this.#closeDialog();
    } catch (error) {
      if (this.#opToken === op) this._dialogError = error instanceof Error ? error.message : String(error);
    } finally {
      if (this.#opToken === op) {
        this.#opToken = undefined;
        this._dialogBusy = false;
      }
    }
  }

  async #downloadResponse(response: Response) {
    if (!response.ok) await readResponse(response);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `casl-${this.#scenario.id}.sqlite`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async #download() {
    try {
      await this.#downloadResponse(await this.#observedRequest({ method: 'GET', path: '/database' }, 'download'));
    } catch (error) {
      this._error = error instanceof Error ? error.message : String(error);
    }
  }

  #inspectResource(type: ResourceType, record: Workspace | Project) {
    this._resource = { type, id: record.id };
    this.#emit('inspector', { interaction: 'resource', resourceId: record.id, resourceType: type });
    this.#observe({ action: 'resource-inspect', resourceType: type });
  }

  #tab(selector: string, change: () => void) {
    const region = this.renderRoot.querySelector<HTMLElement>(selector);
    void transitionTab(region, change, async () => {
      await this.updateComplete;
      if (region && selector === '.authorize .body') region.scrollTop = 0;
    });
  }

  async #saveAbility(restore = false) {
    if (!this.#ready || this.#opToken) return;
    const token = Symbol();
    this.#opToken = token;
    this._dialogBusy = true;
    this._dialogError = '';
    this._abilityStatus = '';
    try {
      const response = await this.#observedRequest(restore ? { method: 'DELETE', path: '/ability' } : {
        method: 'PUT', path: '/ability', body: json({ source: this._abilityDraft }),
      }, restore ? 'restore-ability' : 'save-ability');
      await readResponse(response);
      if (this.#opToken !== token || !this.isConnected) return;
      this.#inspector.select(response.headers.get('x-request-id') ?? undefined);
      this.#closeDialog();
      this._abilityStatus = restore ? 'Default ability restored.' : 'Ability applied to the UI, API, and SQLite.';
      await this.#refresh();
    } catch (error) {
      if (this.#opToken !== token) return;
      this._dialogError = error instanceof Error ? error.message : String(error);
    } finally {
      if (this.#opToken === token) {
        this.#opToken = undefined;
        this._dialogBusy = false;
      }
    }
  }

  #dialogContent(dialog: Dialog, view: DialogActions, source: string): DialogContent {
    switch (dialog.kind) {
      case 'record':
      case 'workspace-members':
      case 'project-members':
      case 'add-user':
        return appDialog(dialog, {
          ...view, users: this.#users, user: this.#user, workspaces: this._workspaces, projects: this._projects,
          workspaceId: this.#workspace.id, tenants: this.#directory?.tenants ?? [],
          mutate: (draft, operation) => void this.#mutate(draft, operation),
        });
      case 'reset': {
        const all = dialog.operation === 'reset-all';
        return {
          title: all ? 'Reset session?' : 'Reset scenario?',
          confirm: true,
          body: confirmation(view, all ? 'Restore the seed data and default policies for every scenario in this session.'
            : 'Restore this scenario’s seed data and default policy.', 'Confirm reset',
            () => this.#mutate({ method: 'POST', path: `/${dialog.operation}` }, dialog.operation)),
        };
      }
      case 'ability':
      case 'restore-ability':
        return abilityDialog(dialog.kind, {
          ...view, source, draft: this._abilityDraft,
          updateDraft: draft => { this._abilityDraft = draft; },
          save: restore => void this.#saveAbility(restore),
        });
      case 'composer':
        return this.#inspector.composerDialog(dialog, this.#users, view, this._dialogError);
    }
  }

  #keepFocusVisible(event: FocusEvent) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    requestAnimationFrame(() => {
      if (!target.matches(':focus-visible')) return;
      const topbar = this.renderRoot.querySelector('.topbar');
      if (topbar && target.getBoundingClientRect().top < topbar.getBoundingClientRect().bottom + 4) {
        target.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
    });
  }

  render() {
    const scenario = this.#scenario;
    const user = this.#user;
    const ability = this.#ability.resolve(scenario, user, this.#selection.relationships, this.#appliedSource);
    const source = this.#appliedSource ?? abilitySource(scenario.id);
    const resource = this._resource;
    const record = (resource?.type === 'Workspace' ? this._workspaces : this._projects)
      .find(row => row.id === resource?.id) ?? this._projects[0] ?? this._workspaces[0];
    const dialog = this._dialog;
    const dialogView = { ready: this.#ready, busy: this._dialogBusy, dismiss: (event?: Event) => this.#dismissDialog(event) };
    const decide = (action: Action, type: ResourceType, record?: Workspace | Project) => inspectAbility(ability, scenario.id, action, type, record);
    return html`<div class="shell">
        ${header(this._runtime, this.theme, theme => { this.theme = theme; })}
        <main class="main" @focusin=${this.#keepFocusVisible}>
          <div class="intro"><div>
              <h1>Define permissions once. Enforce them everywhere.</h1>
              <p>Inspect the same CASL rules in the UI, API, and SQLite.</p>
            </div></div>
          ${scenarioPicker(scenario, this.relationships, id => {
            this.#tab('.scenario-info', () => {
              if (this.#scenario.id === id) return;
              this.scenario = id;
              this.#observe({ action: 'scenario-change' });
            });
          }, mode => {
            this.relationships = mode;
            this.#observe({ action: 'relationship-mode-change' });
          })}
        ${this._error ? html`<div class="error group result" role="alert">${this._error}
          ${this._runtime === 'error' ? html`<button @click=${() => this.#start()}>Retry</button>` : nothing}
          </div>` : nothing}
          <div class="tabs mobile-tabs" aria-label="Playground area">
            ${(['Application', 'Authorization', 'Inspector'] as const).map(area => html`<button
                aria-pressed=${area === this._area} @click=${() => {
              this.#tab('.layout', () => {
                if (this._area === area) return;
                this._area = area;
                this.#observe({ action: 'area-change', area });
              });
              this.#emit('inspector', { interaction: 'area', area });
            }}>${area}</button>`)}
          </div>
          <div class="layout">
            ${pmApp({
            active: this._area === 'Application', disabled: !this.#ready || this._loading,
            loading: this._loading, directoryAvailable: !!this.#directory, showMembers: !!scenario.relationships,
            user, users: this.#users, projects: this._projects, workspaces: this._workspaces,
            workspaceId: this.#workspace.id, workspaceProjects: this.#workspace.projects, workspaceError: this.#workspace.error,
            resource, decide,
            openDialog: dialog => this.#openDialog(dialog),
            selectIdentity: id => {
              this.identity = id;
              this.#observe({ action: 'identity-change', role: this.#user.role });
            },
            selectWorkspace: id => this.#selectWorkspace(id),
            retryWorkspace: () => void this.#workspace.load(),
            inspectResource: (type, record) => this.#inspectResource(type, record),
          })}
            ${authorization({
            active: this._area === 'Authorization', ready: this.#ready, ability, record, source,
            edited: !!this.#appliedSource, status: this._abilityStatus,
            edit: source => {
              this._abilityDraft = source;
              this._abilityStatus = '';
              this.#openDialog({ kind: 'ability' });
            },
            restore: () => this.#openDialog({ kind: 'restore-ability' }),
            inspect: detail => this.#observe({ action: 'authorization-detail', detail }),
          })}
            ${this.#inspector.render(this._area === 'Inspector')}
          </div>
          ${tools(this.#ready, operation => this.#openDialog({ kind: 'reset', operation }), () => void this.#download())}
        </main>
        ${modal(dialog?.kind, dialog && this.#dialogContent(dialog, dialogView, source), this._dialogError, dialogView)}
      </div>`;
  }
}

if (!customElements.get('casl-playground')) customElements.define('casl-playground', CaslPlayground);

declare global {
  interface DocumentEventMap {
    'casl-observe': CustomEvent<CaslObserveDetail>;
  }

  interface HTMLElementEventMap {
    'casl-observe': CustomEvent<CaslObserveDetail>;
  }

  interface WindowEventMap {
    'casl-observe': CustomEvent<CaslObserveDetail>;
  }

  interface HTMLElementTagNameMap {
    'casl-playground': CaslPlayground;
  }
}
