import type { AnyAbility } from '@casl/ability';
import { LitElement, html, nothing, type PropertyValues } from 'lit';
import { guard } from 'lit/directives/guard.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { keyed } from 'lit/directives/keyed.js';
import { repeat } from 'lit/directives/repeat.js';
import { execute, readResponse, replayDraft, type RequestDraft, type Selection } from '../app/client';
import { roles, type Action, type Identity, type Project, type RelationshipMode, type ResourceType, type Role,
  type ScenarioId, type UserDirectory, type Workspace } from '../app/domain';
import { compileEditedAbility } from '../auth/edited-ability';
import { inspectAbility } from '../auth/enforcement';
import type { HttpTrace } from '../inspector/types';
import { inspector, json, requestComposer } from '../inspector/view';
import { defaultApiBase, traceMessage } from '../runtime/protocol';
import { connectRuntime } from '../runtime/register';
import { findScenario, scenarios } from '../scenarios';
import './ability-editor';
import type { AbilityEditor } from './ability-editor';
import caslLogo from './casl-logo.png';
import { highlighted } from './code';
import { docsLink, scenarioDocsLink } from './docs-link';
import { playgroundStyle } from './playground-style';
import { abilitySource } from './source';
import { transitionTab } from './tab-motion';
import { theme } from './theme';

type Area = 'Application' | 'Authorization' | 'Inspector';
type Layer = 'Ability' | 'UI';
type Decide = (action: Action, type: ResourceType, record?: Workspace | Project) => ReturnType<typeof inspectAbility>;
type RequestOperation =
  | `${'create' | 'update' | 'delete'}-${Lowercase<ResourceType>}`
  | 'add-user' | 'edit-relationship' | 'reset' | 'reset-all'
  | 'save-ability' | 'restore-ability' | 'compose' | 'replay' | 'download';

const roleLabels: Record<Role, string> = { viewer: 'Viewer', projectAdmin: 'Project admin', workspaceAdmin: 'Workspace admin' };

const iconPaths = {
  layout: 'M3 5h18v14H3Zm0 4h18M9 9v10',
  feedback: 'M21 5v10a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2ZM10 7.5a2 2 0 1 1 3.2 1.6c-.7.5-1.2.9-1.2 1.9m0 2.5h.01',
  folder: 'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  projects: 'M4 5h16M4 12h16M4 19h16',
  plus: 'M12 5v14M5 12h14',
  edit: 'm14 6 4 4M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4.8 15.8Z',
  delete: 'M3 6h18M9 6V3h6v3m4 0-1 14H6L5 6m5 4v6m4-6v6',
  members: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm4-3.9a4 4 0 0 1 0 7.8',
};

function icon(name: keyof typeof iconPaths) {
  return html`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d=${iconPaths[name]} /></svg>`;
}

type Editor = { type: ResourceType; record?: Workspace | Project; remove?: boolean };
type ComposerDialog = { kind: 'composer'; replay?: { draft: RequestDraft; selection: Selection; users?: Identity[] } };
type Dialog =
  | { kind: 'record'; editor: Editor }
  | { kind: 'workspace-members'; workspace: Workspace }
  | { kind: 'project-members'; project: Project }
  | { kind: 'reset'; operation: 'reset' | 'reset-all' }
  | { kind: 'add-user' | 'ability' | 'restore-ability' }
  | ComposerDialog;

type Observation =
  | { action: 'runtime'; outcome: 'ready' | 'error' }
  | { action: 'scenario-change' | 'relationship-mode-change' }
  | { action: 'identity-change'; role: Role }
  | { action: 'area-change'; area: Area }
  | { action: 'workspace-filter'; scope: 'all' | 'workspace' }
  | { action: 'resource-inspect'; resourceType: ResourceType }
  | { action: 'authorization-detail'; detail: 'rules' | 'attributes' }
  | { action: 'inspector'; interaction: 'clear' | 'select' | 'trace' | 'headers-body' }
  | { action: 'dialog-open'; dialog: Exclude<Dialog['kind'], 'record'> | 'replay' }
  | { action: 'dialog-open'; dialog: 'record'; resourceType: ResourceType; intent: 'create' | 'update' | 'delete' }
  | ({ action: 'request'; operation: RequestOperation } & (
    { outcome: 'success' | 'http-error'; status: number } | { outcome: 'error' | 'invalid' }
  ));

export type CaslObserveDetail = Observation & Pick<Selection, 'scenario' | 'relationships'>;

export class CaslPlayground extends LitElement {
  static styles = [theme, playgroundStyle];
  static properties = {
    scenario: { reflect: true, useDefault: true }, mode: { reflect: true, useDefault: true }, theme: { reflect: true, useDefault: true },
    session: { type: String }, apiBase: { attribute: 'api-base', useDefault: true },
    workerUrl: { attribute: 'worker-url' }, workerScope: { attribute: 'worker-scope' },
    identity: { reflect: true, useDefault: true }, relationships: { reflect: true, useDefault: true },
    _runtime: { state: true }, _error: { state: true }, _loading: { state: true },
    _projects: { state: true }, _workspaces: { state: true }, _directory: { state: true }, _area: { state: true },
    _workspaceId: { state: true }, _workspaceProjects: { state: true }, _workspaceError: { state: true },
    _abilitySource: { state: true }, _abilityDraft: { state: true }, _abilityStatus: { state: true },
    _layer: { state: true }, _resource: { state: true },
    _dialog: { state: true }, _dialogBusy: { state: true }, _dialogError: { state: true },
    _traces: { state: true }, _selected: { state: true }, _detail: { state: true },
    _draft: { state: true }, _message: { state: true },
  };

  scenario: ScenarioId = 'abac';
  mode: 'full' | 'compact' = 'full';
  theme: 'auto' | 'light' | 'dark' = 'auto';
  session?: string;
  apiBase = defaultApiBase;
  workerUrl?: string;
  workerScope?: string;
  identity = 'alice';
  relationships: RelationshipMode = 'denormalized';

  private _runtime: 'starting' | 'ready' | 'error' = 'starting';
  private _error = '';
  private _loading = true;
  private _projects: Project[] = [];
  private _workspaces: Workspace[] = [];
  private _directory?: { scope: string; data: UserDirectory };
  private _workspaceId = '';
  private _workspaceProjects?: Project[];
  private _workspaceError = '';
  private _area: Area = 'Application';
  private _abilitySource: string | null = null;
  private _abilityDraft = '';
  private _abilityStatus = '';
  private _layer: Layer = 'Ability';
  private _resource?: { type: ResourceType; id: string };
  private _traces: HttpTrace[] = [];
  private _selected?: string;
  private _detail = 'Trace';
  private _draft: RequestDraft = { method: 'PATCH', path: '/projects/atlas', body: '{\n  "name": "Atlas API updated"\n}' };
  private _message = '';
  private _dialog?: Dialog;
  private _dialogBusy = false;
  private _dialogError = '';

  readonly #instance = `embed-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`;
  #connection = 0;
  #load?: AbortController;
  #workspaceLoad?: AbortController;
  #opToken?: symbol;
  #sendToken?: symbol;
  #listeners?: AbortController;
  #online?: string;
  #policyContext?: string;
  #compiled?: { source: string; scenario: ScenarioId; define: ReturnType<typeof compileEditedAbility> };
  #ignored = new Set<string>();
  #handles = new Set<string>();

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
    this.#workspaceLoad?.abort();
    this.#online = undefined;
    this.#opToken = undefined;
    this.#sendToken = undefined;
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
      this.#sendToken = undefined;
      this._resource = undefined;
      this._message = '';
      if (changed.has('session')) this.#clearHistory();
    }
    if (runtimeChanged || this.#connection === 0) {
      if (this.#connection !== 0) this.#clearHistory();
      void this.#start();
    } else if (selectionChanged) {
      if (this.#ready) void this.#refresh(true);
      else if (this.#online && this._runtime === 'starting') void this.#start();
    }
    this.#syncDialog();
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

  #syncDialog() {
    const element = this.renderRoot.querySelector('dialog');
    if (!element) return;
    if (!this._dialog) {
      if (element.open) element.close();
      return;
    }
    if (element.open) return;
    element.showModal();
    const editor = element.querySelector<AbilityEditor>('casl-ability-editor');
    if (editor) void editor.updateComplete.then(() => {
      if (element.open && editor.isConnected) editor.focus();
    });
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
    if (trace.session !== this.#selection.session || this.#ignored.has(trace.id)) return;
    const url = new URL(trace.url);
    if (url.origin !== location.origin || !url.pathname.startsWith(`${this.apiBase.replace(/\/+$/, '')}/`)) return;
    this._traces = [trace, ...this._traces.filter(row => row.id !== trace.id)].slice(0, 100);
    this.#emit('request', { trace });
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
    }, signal, id => {
      this.#handles.add(id);
      if (this.#handles.size > 200) this.#handles.delete(this.#handles.values().next().value!);
    });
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
      this.#workspaceLoad?.abort();
      this._workspaceId = '';
      this._workspaceProjects = undefined;
      this._workspaceError = '';
      this._projects = [];
      this._workspaces = [];
      this._loading = true;
    }
    this._error = '';
    try {
      const scope = this.#scopeKey;
      // The seed identity still exists after a reset, even when the last selected user was removed.
      const directory = await this.#request({ method: 'GET', path: '/users' }, 'list-users', controller.signal, {
        ...this.#selection, identity: this.#scenario.seed.identities[0].id,
      }).then(readResponse<UserDirectory>);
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
      if (workspaces.some(workspace => workspace.id === this._workspaceId)) {
        await this.#filterProjects(this._workspaceId);
      } else {
        this.#workspaceLoad?.abort();
        this._workspaceId = '';
        this._workspaceProjects = undefined;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (connecting !== undefined) throw error;
      this._error = error instanceof Error ? error.message : String(error);
    } finally {
      if (!controller.signal.aborted) this._loading = false;
    }
  }

  #selectWorkspace(id: string) {
    if (!this.#ready) return;
    const workspace = this._workspaces.find(row => row.id === id);
    if (id && !workspace) return;
    if (workspace) this.#inspectResource('Workspace', workspace);
    else this._resource = undefined;
    if (this._workspaceId === id) return;
    this._workspaceId = id;
    this.#observe({ action: 'workspace-filter', scope: workspace ? 'workspace' : 'all' });
    if (workspace) {
      void this.#filterProjects(id);
    } else {
      this.#workspaceLoad?.abort();
      void this.#refresh();
    }
  }

  async #filterProjects(workspaceId: string) {
    this.#workspaceLoad?.abort();
    const controller = new AbortController();
    this.#workspaceLoad = controller;
    this._workspaceProjects = undefined;
    this._workspaceError = '';
    try {
      const query = new URLSearchParams({ workspaceId });
      const projects = await this.#request({ method: 'GET', path: `/projects?${query}` }, 'list-projects', controller.signal)
        .then(readResponse<Project[]>);
      if (!controller.signal.aborted) this._workspaceProjects = projects;
    } catch (error) {
      if (!controller.signal.aborted) this._workspaceError = error instanceof Error ? error.message : String(error);
    }
  }

  #clearHistory() {
    this.#ignored = new Set([...this.#handles, ...this._traces.map(row => row.id)]);
    this._traces = [];
    this._selected = undefined;
    this._message = '';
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
        this._selected = response.headers.get('x-request-id') ?? undefined;
        this._detail = 'Trace';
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

  async #send(draft: RequestDraft, operation: 'compose' | 'replay', selection: Selection = this.#selection) {
    const token = Symbol();
    this.#sendToken = token;
    this.#emit('inspector', { interaction: operation });
    this._message = 'Sending request…';
    this._detail = 'Trace';
    this._selected = undefined;
    try {
      const response = await this.#observedRequest(draft, operation, selection);
      if (this.#sendToken === token) {
        this._selected = response.headers.get('x-request-id') ?? undefined;
        this._message = `${draft.method} ${draft.path} · HTTP ${response.status}`;
      }
      const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(draft.method);
      if (mutation && response.ok && selection.scenario === this.#selection.scenario && this.#sendToken === token) await this.#refresh();
      if (response.ok && response.headers.get('content-type') === 'application/vnd.sqlite3') await this.#downloadResponse(response);
    } catch (error) {
      if (this.#sendToken === token) this._message = error instanceof Error ? error.message : String(error);
    }
  }

  #compose(event: SubmitEvent) {
    event.preventDefault();
    const dialog = this._dialog;
    if (dialog?.kind !== 'composer' || !this.#ready) return;
    const { replay } = dialog;
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const identity = data.get('identity');
    if (typeof identity !== 'string' || !identity) return;
    const selection = { ...(replay?.selection ?? this.#selection), identity };
    const operation = replay ? 'replay' : 'compose';
    try {
      const rawHeaders = String(data.get('headers') ?? '').trim();
      const headers = rawHeaders ? JSON.parse(rawHeaders) : {};
      if (!headers || typeof headers !== 'object' || Array.isArray(headers) || Object.values(headers).some(value => typeof value !== 'string')) {
        throw new Error('Headers must be a JSON object with string values.');
      }
      const draft = { ...(replay?.draft ?? this._draft), headers };
      if (!replay) this._draft = draft;
      this.#closeDialog();
      void this.#send(draft, operation, selection);
    } catch (error) {
      this._dialogError = error instanceof Error ? error.message : String(error);
      this.#observe({ action: 'request', operation, outcome: 'invalid' }, selection);
    }
  }

  async #replay(trace: HttpTrace) {
    let selection: Selection | undefined;
    try {
      const scenario = findScenario(trace.scenario);
      if (!scenario) throw new Error('This request has no replayable scenario.');
      const draft = replayDraft(this.apiBase, trace);
      selection = {
        session: this.#selection.session, scenario: scenario.id, identity: trace.identity,
        relationships: trace.request.headers['x-playground-relationships'] === 'sql' ? 'sql' : 'denormalized',
      };
      this.#openDialog({
        kind: 'composer',
        replay: { draft, selection },
      });
      if (scenario.id === this.#scenario.id) return;
      const { users } = await this.#request({ method: 'GET', path: '/users' }, 'list-users', undefined, {
        ...selection, identity: scenario.seed.identities[0].id,
      }).then(readResponse<UserDirectory>);
      const dialog = this._dialog;
      if (dialog?.kind === 'composer' && dialog.replay?.selection === selection) {
        this._dialog = { ...dialog, replay: { ...dialog.replay, users } };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const dialog = this._dialog;
      if (!selection) this._message = message;
      else if (dialog?.kind === 'composer' && dialog.replay?.selection === selection) {
        this._dialogError = `Could not load users. Reopen Replay to try again. ${message}`;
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

  #canButton(label: string, decision: ReturnType<typeof inspectAbility>, run: () => void,
    options: { icon: keyof typeof iconPaths; className?: string; iconOnly?: boolean; unavailable?: string }) {
    const note = decision.allowed ? options.unavailable : decision.matchingRule?.inverted
      ? 'A matching cannot rule denies this action.'
      : decision.action === 'create'
        ? `No matching rule grants ${decision.action}`
        : `No matching rule grants ${decision.action} on this ${decision.subject.toLowerCase()}.`;
    const description = note ? `${label}. ${note}` : label;
    return html`<span class="button-tip" data-tooltip=${ifDefined(note)}
        role=${ifDefined(note ? 'group' : undefined)} aria-label=${ifDefined(note ? description : undefined)}
        title=${ifDefined(!note && options.iconOnly ? label : undefined)} tabindex=${ifDefined(note ? '0' : undefined)}>
        <button
          class="app-action ${options.className ?? ''} ${options.iconOnly ? 'icon-action' : ''}"
          aria-haspopup="dialog"
          aria-label=${description}
          ?disabled=${!!note || !this.#ready || this._loading}
          @click=${run}
        >
          ${icon(options.icon)}${options.iconOnly ? nothing : label}
        </button>
      </span>`;
  }

  #inspectResource(type: ResourceType, record: Workspace | Project) {
    this._resource = { type, id: record.id };
    this._layer = 'Ability';
    this.#emit('inspector', { interaction: 'resource', resourceId: record.id, resourceType: type });
    this.#observe({ action: 'resource-inspect', resourceType: type });
  }

  #workspaceNavigation(counts: Map<string, number>, decide: Decide) {
    const entries = [{ id: '', name: 'All projects' }, ...this._workspaces];
    return html`<div class="workspace-navigation">
        <div class="workspace-nav-head">
          <h3 id="workspace-navigation-heading">Workspaces</h3>
          <select class="workspace-selector" aria-label="Workspace" .value=${this._workspaceId}
            ?disabled=${!this.#ready || this._loading}
            @change=${(event: Event) => this.#selectWorkspace((event.target as HTMLSelectElement).value)}>
            ${entries.map(({ id, name }) => html`<option
                value=${id}
                ?selected=${this._workspaceId === id}
              >${name}</option>`)}
          </select>
          ${this.#canButton('New workspace', decide('create', 'Workspace'),
          () => this.#openDialog({ kind: 'record', editor: { type: 'Workspace' } }), { icon: 'plus', iconOnly: true })}
        </div>
        <nav class="workspace-links" aria-labelledby="workspace-navigation-heading">
          ${repeat(entries, entry => entry.id, ({ id, name }) => {
          const count = id ? counts.get(id) ?? 0 : this._projects.length;
          return html`<button
              class="workspace-link"
              aria-current=${ifDefined(this._workspaceId === id ? 'true' : undefined)}
              aria-description=${ifDefined(this._loading ? undefined : `${count} visible ${count === 1 ? 'project' : 'projects'}`)}
              title=${name}
              ?disabled=${!this.#ready || this._loading}
              @click=${() => this.#selectWorkspace(id)}
            >
              ${icon(id ? 'folder' : 'projects')}<span class="workspace-link-name">${name}</span>
              ${this._loading ? nothing : html`<span
                  class="workspace-count"
                  aria-hidden="true"
                >${count}</span>`}
            </button>`;
        })}
        </nav>
      </div>`;
  }

  #workspaceHeading(workspace: Workspace, decide: Decide) {
    const editor = { type: 'Workspace', record: workspace } as const;
    return html`<header class="workspace-heading">
        <div>
          <h3>${workspace.name}</h3>
          <p class="meta">Tenant · ${workspace.tenantId}</p>
        </div>
        <div class="workspace-actions">
          ${this.#canButton('Settings', decide('update', 'Workspace', workspace),
          () => this.#openDialog({ kind: 'record', editor }), { icon: 'edit' })}
          ${this.#scenario.relationships ? this.#canButton('Workspace members', decide('manage', 'Workspace', workspace),
          () => this.#openDialog({ kind: 'workspace-members', workspace }), { icon: 'members' }) : nothing}
          ${this.#canButton('Delete workspace', decide('delete', 'Workspace', workspace),
          () => this.#openDialog({ kind: 'record', editor: { ...editor, remove: true } }),
          { icon: 'delete', className: 'danger', iconOnly: true })}
        </div>
      </header>`;
  }

  #projectTable(projects: Project[], workspaces: Map<string, Workspace>, allProjects: boolean, decide: Decide) {
    const showMembers = this.#scenario.relationships;
    return html`<table
        class="project-table ${showMembers ? 'with-members' : ''}"
        aria-labelledby="project-list-heading"
      >
        <thead><tr><th scope="col">Project</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
        <tbody>
          ${repeat(projects, project => project.id, project => {
          const chosen = this._resource?.type === 'Project' && this._resource.id === project.id;
          const workspace = workspaces.get(project.workspaceId);
          return html`<tr class="project-row ${chosen ? 'chosen' : ''}">
              <th scope="row">
                <button
                  class="project-name"
                  title="Inspect resource attributes"
                  aria-pressed=${chosen}
                  @click=${() => this.#inspectResource('Project', project)}
                >${project.name}</button>
              ${allProjects ? html`<small class="project-workspace">${workspace?.name ?? 'Restricted workspace'}</small>` : nothing}
              </th>
              <td><span
                  class="project-status"
                  data-status=${project.status}
                >${project.status}</span></td>
              <td><div class="project-actions">
                  ${showMembers ? this.#canButton('Members', decide('manage', 'Workspace', workspace),
                () => this.#openDialog({ kind: 'project-members', project }),
                { icon: 'members', className: 'project-members-action', unavailable: workspace ? undefined : 'This workspace is restricted.' }) : nothing}
                  ${this.#canButton('Edit project', decide('update', 'Project', project),
                () => this.#openDialog({ kind: 'record', editor: { type: 'Project', record: project } }), { icon: 'edit', iconOnly: true })}
                  ${this.#canButton('Delete project', decide('delete', 'Project', project),
                () => this.#openDialog({ kind: 'record', editor: { type: 'Project', record: project, remove: true } }),
                { icon: 'delete', className: 'danger', iconOnly: true })}
                </div></td>
            </tr>`;
        })}
        </tbody>
      </table>`;
  }

  #applicationProjects(decide: Decide) {
    const workspaces = new Map(this._workspaces.map(row => [row.id, row]));
    const workspace = workspaces.get(this._workspaceId);
    const projects = workspace ? this._workspaceProjects : this._projects;
    const loading = this._loading || (projects === undefined && !this._workspaceError);
    const counts = new Map<string, number>();
    for (const project of this._projects) counts.set(project.workspaceId, (counts.get(project.workspaceId) ?? 0) + 1);
    return html`<div class="project-manager">
        ${this.#workspaceNavigation(counts, decide)}
        <div class="project-content">
          ${workspace ? this.#workspaceHeading(workspace, decide) : nothing}
          <header class="project-list-head">
            <div>
            ${workspace ? html`<h4 id="project-list-heading">Projects</h4>` : html`<h3 id="project-list-heading">All projects</h3>`}
            ${!loading && projects ? html`<p class="meta">${projects.length} visible ${projects.length === 1 ? 'project' : 'projects'}</p>` : nothing}
            </div>
            ${this.#canButton('New project', decide('create', 'Project'),
            () => this.#openDialog({ kind: 'record', editor: { type: 'Project' } }),
            { icon: 'plus', className: 'primary', unavailable: workspace && workspace.tenantId !== this.#user.tenantId
              ? 'You can only create projects in your tenant.' : undefined })}
          </header>
          ${this._workspaceError && workspace ? html`<div class="project-list-state">
              <p role="alert">Couldn’t load projects. ${this._workspaceError}</p>
              <button @click=${() => this.#filterProjects(workspace.id)}>Retry</button>
            </div>` : loading ? html`<p
                class="project-list-state"
                role="status"
              >Loading projects…</p>`
          : projects?.length ? this.#projectTable(projects, workspaces, !workspace, decide)
          : html`<p class="project-list-state">No projects visible to this identity.</p>`}
        </div>
      </div>`;
  }

  #editor(editor: Editor) {
    const { type, record, remove } = editor;
    const table = type === 'Project' ? 'projects' : 'workspaces';
    const path = `/${table}${record ? `/${record.id}` : ''}`;
    const creatingProject = !record && type === 'Project';
    const parents = new Map<string, string>();
    if (creatingProject) {
      for (const workspace of this._workspaces) {
        if (workspace.tenantId === this.#user.tenantId) parents.set(workspace.id, workspace.name);
      }
      for (const project of this._projects) {
        if (project.tenantId === this.#user.tenantId && !parents.has(project.workspaceId)) {
          parents.set(project.workspaceId, `Restricted workspace · ${project.name}`);
        }
      }
    }
    return html`<form @submit=${(event: SubmitEvent) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      const changes: Record<string, string> = { name: String(form.get('name') ?? '') };
      if (form.has('status')) changes.status = String(form.get('status'));
      if (form.has('workspace')) changes.workspaceId = String(form.get('workspace'));
      void this.#mutate({ method: remove ? 'DELETE' : record ? 'PATCH' : 'POST', path, body: remove ? undefined : json(changes) },
        `${remove ? 'delete' : record ? 'update' : 'create'}-${type === 'Project' ? 'project' : 'workspace'}`);
    }}>
      ${remove ? html`<p id="dialog-description">Delete this ${type.toLowerCase()} from the current scenario.</p>` : html`<div class="group">
          <label class="growing-field">Name <input
              name="name"
              required
              autofocus
              maxlength="80"
              .value=${record?.name ?? ''}
            ></label>
        ${record && 'status' in record ? html`<label>Status <select name="status">
          ${['active', 'planning', 'archived'].map(item => html`<option ?selected=${item === record.status}>${item}</option>`)}
            </select></label>` : nothing}
        ${creatingProject ? html`<label>Workspace <select name="workspace" required>
              ${parents.size ? [...parents].map(([id, name]) => html`<option
                  value=${id}
                  ?selected=${id === this._workspaceId}
                >${name}</option>`)
            : html`<option value="">No workspace in your tenant is visible</option>`}
            </select></label>` : nothing}
        </div>`}
        ${this.#dialogActions(remove ? 'Confirm delete' : 'Save', remove, creatingProject && !parents.size)}
      </form>`;
  }

  #workspaceMembers(workspace: Workspace) {
    const people = this.#users.filter(person => person.tenantId === workspace.tenantId);
    return html`<form @submit=${(event: SubmitEvent) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      const userId = String(form.get('user'));
      const enabled = form.get('operation') === 'grant';
      const body = { kind: 'workspaceMember', userId, enabled };
      void this.#mutate({ method: 'PATCH', path: `/workspaces/${workspace.id}/relationships`, body: json(body) }, 'edit-relationship');
    }}>
        <div class="group">
          <label>User<select
              name="user"
              autofocus
            >${people.map(user => html`<option value=${user.id}>${user.name}</option>`)}</select></label>
          <label>Change<select name="operation"><option value="grant">Grant</option><option value="revoke">Revoke</option></select></label>
        </div>
        ${this.#dialogActions('Apply change')}
      </form>`;
  }

  #projectMembers(project: Project) {
    const people = this.#users.filter(person => person.tenantId === project.tenantId);
    const names = new Map(people.map(person => [person.id, person.name]));
    const memberIds = new Set(project.memberships.map(member => member.userId));
    const available = people.filter(person => !memberIds.has(person.id));
    const change = (userId: string, enabled: boolean) => {
      const body = { kind: 'projectAdmin', projectId: project.id, userId, enabled };
      void this.#mutate({ method: 'PATCH', path: `/workspaces/${project.workspaceId}/relationships`, body: json(body) }, 'edit-relationship');
    };
    return html`
      <h3 id="project-admins-heading">Project admins</h3>
      ${memberIds.size ? html`<ul
          class="project-member-list"
          role="list"
          aria-labelledby="project-admins-heading"
        >
          ${[...memberIds].map(id => {
          const name = names.get(id) ?? id;
          return html`<li><span>${name}</span>
              <button type="button" class="danger" aria-label=${`Remove ${name}`}
                ?disabled=${this._dialogBusy || !this.#ready} @click=${() => change(id, false)}>Remove</button>
            </li>`;
        })}
        </ul>` : html`<p class="meta">No project admins yet.</p>`}
      ${available.length ? html`<form
          class="project-member-form"
          @submit=${(event: SubmitEvent) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget as HTMLFormElement);
        const userId = form.get('user');
        if (typeof userId === 'string') change(userId, true);
      }}
        >
          <div class="group">
            <label class="growing-field">User<select
                name="user"
                required
                autofocus
                ?disabled=${this._dialogBusy}
              >
                <option value="" selected disabled>Choose a user</option>
            ${available.map(person => html`<option value=${person.id}>${person.name}</option>`)}
              </select></label>
          </div>
          ${this.#dialogActions('Add project admin')}
        </form>` : html`
          <p class="meta project-member-form">Everyone in this tenant is already a project admin.</p>
          <div class="dialog-actions">
            <button
              type="button"
              ?disabled=${this._dialogBusy}
              @click=${() => this.#dismissDialog()}
            >Close</button>
          </div>
      `}
    `;
  }

  #addUserForm() {
    const tenants = this.#directory?.tenants ?? [];
    return html`<form class="add-user-form" @submit=${(event: SubmitEvent) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      const body = { name: form.get('name'), role: form.get('role'), tenantId: form.get('tenant') };
      void this.#mutate({ method: 'POST', path: '/users', body: json(body) }, 'add-user');
    }}>
        <label>Name <input
            name="name"
            required
            autofocus
            maxlength="80"
            ?disabled=${this._dialogBusy}
          ></label>
        <div class="group">
          <label class="growing-field">Role <select name="role" ?disabled=${this._dialogBusy}>
          ${roles.map(role => html`<option value=${role}>${roleLabels[role]}</option>`)}
            </select></label>
          <label class="growing-field">Tenant <select name="tenant" ?disabled=${this._dialogBusy}>
              ${tenants.map(tenant => html`<option
                  value=${tenant}
                  ?selected=${tenant === this.#user.tenantId}
                >${tenant}</option>`)}
            </select></label>
        </div>
        ${this.#dialogActions('Add user', false, !tenants.length)}
      </form>`;
  }

  #tab(selector: string, change: () => void) {
    const region = this.renderRoot.querySelector<HTMLElement>(selector);
    void transitionTab(region, change, async () => {
      await this.updateComplete;
      if (region && selector === '.authorize .body') region.scrollTop = 0;
    });
  }

  #activeAbility() {
    const scenario = this.#scenario;
    const edited = this.#appliedSource;
    if (!edited) return scenario.ability(this.#user, this.#selection.relationships);
    if (this.#compiled?.source !== edited || this.#compiled.scenario !== scenario.id) {
      this.#compiled = { source: edited, scenario: scenario.id, define: compileEditedAbility(edited, scenario.id) };
    }
    return this.#compiled.define(this.#user, this.#selection.relationships);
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
      this._selected = response.headers.get('x-request-id') ?? undefined;
      this.#closeDialog();
      this._detail = 'Trace';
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

  #permissionSource() {
    const code = this.#appliedSource ?? abilitySource(this.#scenario.id);
    return html`
      <div class="code-heading group"><h3>Permission definition</h3>
        <div class="group">
          ${this.#appliedSource
            ? html`
              <button
                aria-haspopup="dialog"
                ?disabled=${!this.#ready}
                @click=${() => this.#openDialog({ kind: 'restore-ability' })}
              >Restore default</button>`
            : nothing}
          <button aria-haspopup="dialog" ?disabled=${!this.#ready} @click=${() => {
            this._abilityDraft = code;
            this._abilityStatus = '';
            this.#openDialog({ kind: 'ability' });
          }}>Edit ability</button>
        </div>
      </div>
      <pre><code>${guard([code], () => highlighted(code, 'typescript'))}</code></pre>
      ${this._abilityStatus ? html`<p
          class="policy-feedback meta"
          role="status"
        >${this._abilityStatus}</p>` : nothing}
    `;
  }

  #dialogActions(label: string, destructive = false, disabled = false) {
    return html`<div class="dialog-actions">
        <button type="button" ?autofocus=${destructive} ?disabled=${this._dialogBusy}
          @click=${() => this.#dismissDialog()}>Cancel</button>
        <button
          class=${destructive ? 'danger' : 'primary'}
          ?disabled=${disabled || this._dialogBusy || !this.#ready}
        >${label}</button>
      </div>`;
  }

  #confirmation(description: string, label: string, confirm: () => void) {
    return html`<form @submit=${(event: SubmitEvent) => { event.preventDefault(); confirm(); }}>
        <p id="dialog-description">${description}</p>
        ${this.#dialogActions(label, true)}
      </form>`;
  }

  #dialogContent(dialog: Dialog) {
    switch (dialog.kind) {
      case 'record': {
        const { type, record, remove } = dialog.editor;
        return {
          title: remove ? `Delete ${record?.name}?` : `${record ? 'Edit' : 'New'} ${type.toLowerCase()}`,
          confirm: remove, body: this.#editor(dialog.editor),
        };
      }
      case 'workspace-members':
        return { title: `Workspace members · ${dialog.workspace.name}`, body: this.#workspaceMembers(dialog.workspace) };
      case 'project-members':
        return { title: `Project members · ${dialog.project.name}`, body: this.#projectMembers(dialog.project) };
      case 'add-user':
        return { title: 'Add user', body: this.#addUserForm() };
      case 'reset': {
        const all = dialog.operation === 'reset-all';
        return {
          title: all ? 'Reset session?' : 'Reset scenario?',
          confirm: true,
          body: this.#confirmation(all ? 'Restore the seed data and default policies for every scenario in this session.'
            : 'Restore this scenario’s seed data and default policy.', 'Confirm reset',
            () => this.#mutate({ method: 'POST', path: `/${dialog.operation}` }, dialog.operation)),
        };
      }
      case 'restore-ability':
        return {
          title: 'Restore default ability?',
          confirm: true,
          body: this.#confirmation('Replace the saved policy with the default ability. Your project data will be kept.',
            'Restore default', () => this.#saveAbility(true)),
        };
      case 'ability':
        return {
          title: 'Edit ability',
          wide: true,
          body: html`<form @submit=${(event: SubmitEvent) => { event.preventDefault(); void this.#saveAbility(); }}>
              <casl-ability-editor .value=${this._abilityDraft}
                @ability-input=${(event: CustomEvent<string>) => { this._abilityDraft = event.detail; }}></casl-ability-editor>
              <p class="policy-feedback meta">Use can, cannot, and conditions on the playground’s resource fields.</p>
              ${this.#dialogActions('Save & apply', false, this._abilityDraft === (this.#appliedSource ?? abilitySource(this.#scenario.id)))}
            </form>`,
        };
      case 'composer': {
        const { replay } = dialog;
        const users = replay && replay.selection.scenario !== this.#scenario.id ? replay.users : this.#users;
        return {
          title: 'Compose request',
          wide: true,
          body: requestComposer({
            apiBase: this.apiBase.replace(/\/+$/, ''), ready: this.#ready,
            draft: replay?.draft ?? this._draft, replay: replay?.selection,
            identity: replay?.selection.identity ?? this.#user.id, users,
            usersFailed: !users && !!this._dialogError,
            cancel: () => this.#dismissDialog(),
            send: event => this.#compose(event),
            updateDraft: draft => {
              if (dialog.replay) this._dialog = { ...dialog, replay: { ...dialog.replay, draft } };
              else this._draft = draft;
            },
          }),
        };
      }
    }
  }

  #renderDialog() {
    const content = this._dialog && this.#dialogContent(this._dialog);
    return html`<dialog
        class="modal ${content?.wide ? 'modal-wide' : ''}"
        aria-labelledby="dialog-title"
        aria-describedby=${ifDefined(content?.confirm ? 'dialog-description' : undefined)}
        aria-busy=${this._dialogBusy}
        @cancel=${this.#dismissDialog}
      >
        ${content ? keyed(this._dialog?.kind, html`
          <header class="dialog-head"><h2 id="dialog-title">${content.title}</h2></header>
          <div class="dialog-body">
            ${content.body}
            ${this._dialogError ? html`<p
                class="dialog-error error"
                role="alert"
              >${this._dialogError}</p>` : nothing}
          </div>`) : nothing}
      </dialog>`;
  }

  #authorization(ability: AnyAbility) {
    const selection = this._resource;
    const record = (selection?.type === 'Workspace' ? this._workspaces : this._projects)
      .find(row => row.id === selection?.id) ?? this._projects[0] ?? this._workspaces[0];
    return html`
      <section
        class="panel authorize"
        data-active=${this._area === 'Authorization'}
        aria-labelledby="authorization-heading"
      >
        <div class="panel-head">
          <h2 id="authorization-heading">
            <span aria-hidden="true">{ }</span> Authorization
          </h2>
          <div class="group">
            ${docsLink('guide/define-rules/#ability-builder-class', 'Define ability rules')}
          </div>
        </div>
        <div class="body">
          ${keyed(this._layer, html`
            <div class="tab-enter">
              ${this.#permissionSource()}
              <details class="code-details" @toggle=${(event: Event) => {
              if ((event.currentTarget as HTMLDetailsElement).open) this.#observe({ action: 'authorization-detail', detail: 'rules' });
            }}>
                <summary>Resolved CASL rules</summary>
              <pre>${highlighted(json(ability.rules), 'json')}</pre>
              </details>
              <details class="code-details" @toggle=${(event: Event) => {
              if ((event.currentTarget as HTMLDetailsElement).open) this.#observe({ action: 'authorization-detail', detail: 'attributes' });
            }}>
                <summary>Resource attributes${record ? ` · ${record.name}` : ''}</summary>
              <pre>${record ? highlighted(json(record), 'json') : 'Select a resource in the application.'}</pre>
              </details>
            </div>
        `)}
        </div>
      </section>`;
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
    const ability = this.#activeAbility();
    const decide = (action: Action, type: ResourceType, record?: Workspace | Project) => inspectAbility(ability, scenario.id, action, type, record);
    const selected = this._traces.find(trace => trace.id === this._selected)
      ?? this._traces.find(trace => trace.scenario === scenario.id && trace.identity === user.id
        && trace.request.headers['x-playground-operation'] === 'list-projects')
      ?? this._traces[0];
    return html`<div class="shell">
        <header class="topbar"><div class="top-inner">
            <div class="brand-group">
              <div class="brand"><img
                  class="mark"
                  src=${caslLogo}
                  alt=""
                  width="35"
                  height="35"
                ><strong>CASL Playground</strong></div>
              <a
                class="header-link feedback-link"
                href="https://github.com/stalniy/casl/discussions/new?category=playground"
                target="_blank"
                rel="noopener noreferrer"
                title="Questions &amp; feedback"
                aria-label="Questions &amp; feedback (opens GitHub in a new tab)"
              >${icon('feedback')}</a>
            </div>
            <div class="group top-actions">
              <span class="runtime" role="status" data-state=${this._runtime}>${{
            starting: 'Starting browser runtime', ready: 'Service Worker active', error: 'Runtime unavailable',
          }[this._runtime]}</span>
              <a
                class="examples-link"
                href="https://github.com/stalniy/casl-examples"
                target="_blank"
                rel="noopener noreferrer"
              >More examples</a>
              <select
                aria-label="Theme"
                @change=${(event: Event) => { this.theme = (event.target as HTMLSelectElement).value as typeof this.theme; }}
              >
                ${(['auto', 'light', 'dark'] as const).map(item => html`<option
                    value=${item}
                    ?selected=${this.theme === item}
                  >${item === 'auto' ? 'System' : item[0].toUpperCase() + item.slice(1)}</option>`)}
              </select>
              <a
                class="header-link"
                href="https://github.com/stalniy/casl-playground/"
                target="_blank"
                rel="noopener noreferrer"
              >About</a>
            </div>
          </div></header>
        <main class="main" @focusin=${this.#keepFocusVisible}>
          <div class="intro"><div>
              <h1>Define permissions once. Enforce them everywhere.</h1>
              <p>Inspect the same CASL rules in the UI, API, and SQLite.</p>
            </div></div>
          <section class="scenario" aria-label="Authorization scenarios">
            <div class="tabs" aria-label="Scenarios">
              ${scenarios.map(item => html`<button
                  aria-pressed=${scenario.id === item.id}
                  @click=${() => this.#tab('.scenario-info', () => {
                if (this.#scenario.id === item.id) return;
                this.scenario = item.id;
                this.#observe({ action: 'scenario-change' });
              })}
                >${item.label}</button>`)}
            </div>
            <div class="scenario-info">
            ${keyed(scenario.id, html`<p class="tab-enter">${scenario.description}
                ${scenarioDocsLink(scenario.id, this.relationships)}</p>`)}
            ${scenario.relationships ? html`<label>Relationship approach
                <select aria-label="Relationship approach" @change=${(event: Event) => {
                this.relationships = (event.target as HTMLSelectElement).value as RelationshipMode;
                this.#observe({ action: 'relationship-mode-change' });
              }}>
                  <option
                    value="denormalized"
                    ?selected=${this.relationships !== 'sql'}
                  >Denormalized</option>
                  <option
                    value="sql"
                    ?selected=${this.relationships === 'sql'}
                  >SQL relations</option>
                </select>
              </label>` : nothing}
            </div>
          </section>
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
            <section
              class="panel application"
              data-active=${this._area === 'Application'}
              aria-labelledby="app-heading"
            >
              <div class="panel-head">
                <h2 id="app-heading">${icon('layout')} Application</h2>
                <div class="group">${docsLink('guide/intro/#checking-logic', 'Check permissions')}</div>
              </div>
              <div class="identity">
                <label>Acting as <select aria-label="Current user" @change=${(event: Event) => {
                this.identity = (event.target as HTMLSelectElement).value;
                this.#observe({ action: 'identity-change', role: this.#user.role });
              }}>${this.#users.map(identity => html`<option
                  value=${identity.id}
                  ?selected=${identity.id === user.id}
                >${identity.name} (${identity.role})</option>`)}</select></label>
                <div class="group">
                  <span class="pill good">${user.role}</span><span class="pill">${user.tenantId}</span>
                  <button
                    class="app-action"
                    type="button"
                    aria-haspopup="dialog"
                    ?disabled=${!this.#ready || this._loading || !this.#directory}
                    @click=${() => this.#openDialog({ kind: 'add-user' })}
                  >${icon('plus')}Add user</button>
                </div>
              </div>
              ${this.#applicationProjects(decide)}
            </section>
            ${this.#authorization(ability)}
            ${inspector({
            active: this._area === 'Inspector', ready: this.#ready, traces: this._traces, selected,
            detail: this._detail, apiBase: this.apiBase.replace(/\/+$/, ''), message: this._message,
            clear: () => {
              this.#clearHistory();
              this.#emit('inspector', { interaction: 'clear' });
              this.#observe({ action: 'inspector', interaction: 'clear' });
            },
            openComposer: () => this.#openDialog({ kind: 'composer' }),
            replay: trace => this.#replay(trace),
            select: trace => {
              this._selected = trace.id;
              this._detail = 'Trace';
              this.#emit('inspector', { interaction: 'select', requestId: trace.id });
              this.#observe({ action: 'inspector', interaction: 'select' });
            },
            selectDetail: detail => {
              this.#tab('.request-content', () => {
                if (this._detail === detail) return;
                this._detail = detail;
                this.#observe({ action: 'inspector', interaction: detail === 'Trace' ? 'trace' : 'headers-body' });
              });
              this.#emit('inspector', { interaction: 'request-detail', detail });
            },
          })}
          </div>
          <footer class="tools">
            <small>Browser-local simulation · SQLite WASM · IndexedDB</small>
            <div class="group">
              <button
                aria-haspopup="dialog"
                ?disabled=${!this.#ready}
                @click=${() => this.#openDialog({ kind: 'reset', operation: 'reset' })}
              >Reset scenario</button>
              <button
                aria-haspopup="dialog"
                ?disabled=${!this.#ready}
                @click=${() => this.#openDialog({ kind: 'reset', operation: 'reset-all' })}
              >Reset session</button>
              <button
                ?disabled=${!this.#ready}
                @click=${() => this.#download()}
              >Download SQLite</button>
            </div>
          </footer>
        </main>
        ${this.#renderDialog()}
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
