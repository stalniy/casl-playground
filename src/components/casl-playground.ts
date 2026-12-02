import type { MongoAbility } from '@casl/ability';
import { LitElement, html, nothing, type PropertyValues } from 'lit';
import { guard } from 'lit/directives/guard.js';
import { repeat } from 'lit/directives/repeat.js';
import { keyed } from 'lit/directives/keyed.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { compileEditedAbility } from '../auth/edited-ability';
import { inspectAbility } from '../auth/enforcement';
import { execute, readResponse, replayDraft, type RequestDraft, type Selection } from '../app/client';
import type { Action, Project, RelationshipMode, ResourceType, ScenarioId, Workspace } from '../app/domain';
import { findScenario, scenarios } from '../scenarios';
import { connectRuntime } from '../runtime/register';
import { defaultApiBase, traceMessage } from '../runtime/protocol';
import { inspector, json, requestComposer } from '../inspector/view';
import type { HttpTrace } from '../inspector/types';
import { theme } from './theme';
import { playgroundStyle } from './playground-style';
import { abilitySource, uiSource } from './source';
import { highlighted } from './code';
import { transitionTab } from './tab-motion';
import type { AbilityEditor } from './ability-editor';
import './ability-editor';

type Area = 'Application' | 'Authorization' | 'Inspector';
type Layer = 'Ability' | 'UI';
type Decide = (action: Action, type: ResourceType, record?: Workspace | Project) => ReturnType<typeof inspectAbility>;
type WorkspaceGroup = { id: string; workspace?: Workspace; projects: Project[] };

function groupWorkspaces(workspaces: Workspace[], projects: Project[]) {
  const groups = new Map<string, WorkspaceGroup>();
  for (const workspace of workspaces) {
    groups.set(workspace.id, { id: workspace.id, workspace, projects: [] });
  }
  for (const project of projects) {
    const group = groups.get(project.workspaceId) ?? { id: project.workspaceId, projects: [] };
    group.projects.push(project);
    groups.set(group.id, group);
  }
  return [...groups.values()];
}

type Editor = { type: ResourceType; record?: Workspace | Project; remove?: boolean };
type ComposerDialog = { kind: 'composer'; replay?: { draft: RequestDraft; selection: Selection } };
type Dialog =
  | { kind: 'record'; editor: Editor }
  | { kind: 'relationships'; workspace: Workspace }
  | { kind: 'reset'; operation: 'reset' | 'reset-all' }
  | { kind: 'ability' | 'restore-ability' }
  | ComposerDialog;

export class CaslPlayground extends LitElement {
  static styles = [theme, playgroundStyle];
  static properties = {
    scenario: { reflect: true, useDefault: true }, mode: { reflect: true, useDefault: true }, theme: { reflect: true, useDefault: true },
    session: { type: String }, apiBase: { attribute: 'api-base', useDefault: true },
    workerUrl: { attribute: 'worker-url' }, workerScope: { attribute: 'worker-scope' },
    identity: { reflect: true, useDefault: true }, relationships: { reflect: true, useDefault: true },
    _runtime: { state: true }, _error: { state: true }, _loading: { state: true },
    _projects: { state: true }, _workspaces: { state: true }, _area: { state: true },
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
  #opToken?: symbol;
  #sendToken?: symbol;
  #listeners?: AbortController;
  #online?: string;
  #policyContext?: string;
  #compiled?: { source: string; scenario: ScenarioId; define: ReturnType<typeof compileEditedAbility> };
  #ignored = new Set<string>();
  #handles = new Set<string>();

  get #scenario() { return findScenario(this.scenario) ?? scenarios[3]; }
  get #user() { return this.#scenario.seed.identities.find(user => user.id === this.identity) ?? this.#scenario.seed.identities[0]; }
  get #selection() {
    return { scenario: this.#scenario.id, identity: this.#user.id, session: this.session ?? this.#instance,
      relationships: this.relationships === 'sql' ? 'sql' : 'denormalized' } as const;
  }
  get #policyKey() { return json([this.#connectionKey, this.#selection.session, this.#scenario.id]); }
  get #appliedSource() { return this.#policyKey === this.#policyContext ? this._abilitySource : null; }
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
    } catch (error) {
      if (sequence !== this.#connection) return;
      this._runtime = 'error';
      this._loading = false;
      this._error = error instanceof Error ? error.message : String(error);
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

  async #refresh(clear = false, connecting?: number) {
    this.#load?.abort();
    const controller = new AbortController();
    this.#load = controller;
    if (clear) {
      this._projects = [];
      this._workspaces = [];
      this._loading = true;
    }
    this._error = '';
    try {
      const [projects, workspaces, policy] = await Promise.all([
        this.#request({ method: 'GET', path: '/projects' }, 'list-projects', controller.signal).then(readResponse<Project[]>),
        this.#request({ method: 'GET', path: '/workspaces' }, 'list-workspaces', controller.signal).then(readResponse<Workspace[]>),
        this.#request({ method: 'GET', path: '/ability' }, 'read-ability', controller.signal).then(readResponse<{ source: string | null }>),
      ]);
      if (controller.signal.aborted) return;
      this._projects = projects;
      this._workspaces = workspaces;
      this.#policyContext = this.#policyKey;
      this._abilitySource = policy.source;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (connecting !== undefined) throw error;
      this._error = error instanceof Error ? error.message : String(error);
    } finally {
      if (!controller.signal.aborted) this._loading = false;
    }
  }

  #clearHistory() {
    this.#ignored = new Set([...this.#handles, ...this._traces.map(row => row.id)]);
    this._traces = [];
    this._selected = undefined;
    this._message = '';
  }

  async #mutate(draft: RequestDraft, operation: string) {
    if (!this.#ready || this.#opToken) return;
    const op = Symbol();
    this.#opToken = op;
    this._dialogBusy = true;
    this._dialogError = '';
    try {
      const response = await this.#request(draft, operation);
      if (this.#opToken === op) {
        this._selected = response.headers.get('x-request-id') ?? undefined;
        this._detail = 'Trace';
      }
      await readResponse(response);
      if (this.#opToken !== op || !this.isConnected) return;
      this.#closeDialog();
      await this.#refresh();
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
      const response = await this.#request(draft, operation, undefined, selection);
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
    if (dialog?.kind !== 'composer') return;
    try {
      const data = new FormData(event.currentTarget as HTMLFormElement);
      const rawHeaders = String(data.get('headers') ?? '').trim();
      const headers = rawHeaders ? JSON.parse(rawHeaders) : {};
      if (!headers || typeof headers !== 'object' || Array.isArray(headers) || Object.values(headers).some(value => typeof value !== 'string')) {
        throw new Error('Headers must be a JSON object with string values.');
      }
      const { replay } = dialog;
      this.#closeDialog();
      void this.#send({ ...(replay?.draft ?? this._draft), headers }, replay ? 'replay' : 'compose', replay?.selection);
    } catch (error) {
      this._dialogError = error instanceof Error ? error.message : String(error);
    }
  }

  #replay(trace: HttpTrace) {
    try {
      const scenario = findScenario(trace.scenario);
      if (!scenario) throw new Error('This request has no replayable scenario.');
      this.#openDialog({
        kind: 'composer',
        replay: {
          draft: replayDraft(this.apiBase, trace),
          selection: {
            session: this.#selection.session, scenario: scenario.id, identity: trace.identity,
            relationships: trace.request.headers['x-playground-relationships'] === 'sql' ? 'sql' : 'denormalized',
          },
        },
      });
    } catch (error) {
      this._message = error instanceof Error ? error.message : String(error);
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
      await this.#downloadResponse(await this.#request({ method: 'GET', path: '/database' }, 'download'));
    } catch (error) {
      this._error = error instanceof Error ? error.message : String(error);
    }
  }

  #canButton(label: string, decision: ReturnType<typeof inspectAbility>, run: () => void, className = '') {
    const note = decision.allowed ? undefined : decision.matchingRule?.inverted
      ? 'A matching cannot rule denies this action.'
      : `No matching rule grants ${decision.action} on this ${decision.subject.toLowerCase()}.`;
    return html`<span class="button-tip" title=${ifDefined(note)} tabindex=${ifDefined(note ? '0' : undefined)}>
      <button class=${className} aria-haspopup="dialog" aria-label=${note ? `${label}. ${note}` : label} ?disabled=${!decision.allowed || !this.#ready || this._loading} @click=${run}>${label}</button>
    </span>`;
  }

  #resourceButton(type: ResourceType, record: Workspace | Project, chosen: boolean) {
    return html`<button title="Inspect resource attributes" aria-pressed=${chosen} @click=${() => {
      this._resource = { type, id: record.id };
      this._layer = 'Ability';
      this.#emit('inspector', { interaction: 'resource', resourceId: record.id, resourceType: type });
    }}>${record.name}</button>`;
  }

  #recordActions(type: ResourceType, record: Workspace | Project, decide: Decide) {
    return html`<div class="group">
      ${'status' in record ? html`<span class="pill">${record.status}</span>` : nothing}
      ${this.#canButton('Edit', decide('update', type, record), () => this.#openDialog({ kind: 'record', editor: { type, record } }))}
      ${this.#canButton('Delete', decide('delete', type, record), () => this.#openDialog({ kind: 'record', editor: { type, record, remove: true } }), 'danger')}
      ${type === 'Workspace' && this.#scenario.relationships
        ? this.#canButton('Relationships', decide('manage', type, record), () => this.#openDialog({ kind: 'relationships', workspace: record })) : nothing}
    </div>`;
  }

  #workspaceHierarchy(decide: Decide) {
    const groups = groupWorkspaces(this._workspaces, this._projects);
    return html`<div class="section-head">
      <h3 id="workspace-list-heading">Workspaces</h3>
      <div class="group">
        ${this.#canButton('New project', decide('create', 'Project'), () => this.#openDialog({ kind: 'record', editor: { type: 'Project' } }))}
        ${this.#canButton('New workspace', decide('create', 'Workspace'), () => this.#openDialog({ kind: 'record', editor: { type: 'Workspace' } }), 'primary')}
      </div>
    </div>
    ${groups.length ? html`<ul class="workspace-list" role="list" aria-labelledby="workspace-list-heading">
      ${repeat(groups, group => group.id, ({ id, workspace, projects }) => {
        const heading = `workspace-${id}`;
        const chosen = this._resource?.type === 'Workspace' && this._resource.id === id;
        const tenant = workspace?.tenantId ?? projects[0].tenantId;
        return html`<li class="workspace-group" data-workspace-id=${id}>
          <div class="record workspace-header ${chosen ? 'chosen' : ''}">
            <div class="record-title">
              <h4 id=${heading}>${workspace ? this.#resourceButton('Workspace', workspace, chosen) : `Workspace ${id}`}</h4>
              <small class="mono">${tenant}${workspace ? '' : ' · Workspace details restricted'}</small>
            </div>
            <div class="group">
              <span class="pill">${projects.length} ${projects.length === 1 ? 'project' : 'projects'}</span>
              ${workspace ? this.#recordActions('Workspace', workspace, decide) : nothing}
            </div>
          </div>
          ${projects.length ? html`<ul class="project-list" role="list" aria-label="Projects" aria-describedby=${heading}>
            ${repeat(projects, project => project.id, project => {
              const chosen = this._resource?.type === 'Project' && this._resource.id === project.id;
              return html`<li class="record project-row ${chosen ? 'chosen' : ''}">
                <div class="record-title">${this.#resourceButton('Project', project, chosen)}</div>
                ${this.#recordActions('Project', project, decide)}
              </li>`;
            })}
          </ul>` : html`<p class="workspace-empty meta">No projects visible to this identity.</p>`}
        </li>`;
      })}
    </ul>` : html`<p class="empty workspace-empty-list">${this._loading ? 'Loading records…' : 'No workspaces or projects visible to this identity.'}</p>`}`;
  }

  #editor(editor: Editor) {
    const { type, record, remove } = editor;
    const table = type === 'Project' ? 'projects' : 'workspaces';
    const path = `/${table}${record ? `/${record.id}` : ''}`;
    const creatingProject = !record && type === 'Project';
    const parents = creatingProject
      ? groupWorkspaces(this._workspaces, this._projects).filter(group =>
        (group.workspace?.tenantId ?? group.projects[0].tenantId) === this.#user.tenantId)
      : [];
    return html`<form @submit=${(event: SubmitEvent) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      const changes: Record<string, string> = { name: String(form.get('name') ?? '') };
      if (form.has('status')) changes.status = String(form.get('status'));
      if (form.has('workspace')) changes.workspaceId = String(form.get('workspace'));
      void this.#mutate({ method: remove ? 'DELETE' : record ? 'PATCH' : 'POST', path, body: remove ? undefined : json(changes) },
        `${remove ? 'delete' : record ? 'update' : 'create'}-${type.toLowerCase()}`);
    }}>
      ${remove ? html`<p id="dialog-description">Delete this ${type.toLowerCase()} from the current scenario.</p>` : html`<div class="group">
        <label class="growing-field">Name <input name="name" required autofocus maxlength="80" .value=${record?.name ?? ''}></label>
        ${record && 'status' in record ? html`<label>Status <select name="status">
          ${['active', 'planning', 'archived'].map(item => html`<option ?selected=${item === record.status}>${item}</option>`)}
        </select></label>` : nothing}
        ${creatingProject ? html`<label>Workspace <select name="workspace" required>
          ${parents.length ? parents.map(group => html`<option value=${group.id}>${group.workspace?.name ?? group.id}</option>`)
            : html`<option value="">No workspace in your tenant is visible</option>`}
        </select></label>` : nothing}
      </div>`}
      ${this.#dialogActions(remove ? 'Confirm delete' : 'Save', remove, creatingProject && !parents.length)}
    </form>`;
  }

  #relationshipEditor(workspace: Workspace) {
    const people = this.#scenario.seed.identities.filter(person => person.tenantId === workspace.tenantId);
    const projects = this._projects.filter(project => project.workspaceId === workspace.id);
    return html`<form @submit=${(event: SubmitEvent) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      const target = String(form.get('target'));
      const userId = String(form.get('user'));
      const enabled = form.get('operation') === 'grant';
      const body = target === 'workspace' ? { kind: 'workspaceMember', userId, enabled } : { kind: 'projectAdmin', projectId: target, userId, enabled };
      void this.#mutate({ method: 'PATCH', path: `/workspaces/${workspace.id}/relationships`, body: json(body) }, 'edit-relationship');
    }}>
      <div class="group">
        <label>Relationship<select name="target" autofocus><option value="workspace">Workspace member</option>
          ${projects.map(project => html`<option value=${project.id}>${project.name} · project admin</option>`)}
        </select></label>
        <label>User<select name="user">${people.map(user => html`<option value=${user.id}>${user.name}</option>`)}</select></label>
        <label>Change<select name="operation"><option value="grant">Grant</option><option value="revoke">Revoke</option></select></label>
      </div>
      ${this.#dialogActions('Apply change')}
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
      const response = await this.#request(restore ? { method: 'DELETE', path: '/ability' } : {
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
      <div class="code-heading group"><h3>Permission definition <small> · TypeScript</small></h3>
        <div class="group">
          ${this.#appliedSource ? html`<button aria-haspopup="dialog" ?disabled=${!this.#ready}
            @click=${() => this.#openDialog({ kind: 'restore-ability' })}>Restore default</button>` : nothing}
          <button aria-haspopup="dialog" ?disabled=${!this.#ready} @click=${() => {
            this._abilityDraft = code;
            this._abilityStatus = '';
            this.#openDialog({ kind: 'ability' });
          }}>Edit ability</button>
        </div>
      </div>
      <pre><code>${guard([code], () => highlighted(code, 'typescript'))}</code></pre>
      ${this._abilityStatus ? html`<p class="policy-feedback meta" role="status">${this._abilityStatus}</p>` : nothing}
    `;
  }

  #dialogActions(label: string, destructive = false, disabled = false) {
    return html`<div class="dialog-actions">
      <button type="button" ?autofocus=${destructive} ?disabled=${this._dialogBusy}
        @click=${() => this.#dismissDialog()}>Cancel</button>
      <button class=${destructive ? 'danger' : 'primary'} ?disabled=${disabled || this._dialogBusy || !this.#ready}>${label}</button>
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
      case 'relationships':
        return { title: `Relationships · ${dialog.workspace.name}`, body: this.#relationshipEditor(dialog.workspace) };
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
      case 'composer':
        return {
          title: 'Compose request',
          wide: true,
          body: requestComposer({
            apiBase: this.apiBase.replace(/\/+$/, ''), ready: this.#ready,
            draft: dialog.replay?.draft ?? this._draft, selection: dialog.replay?.selection,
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

  #renderDialog() {
    const content = this._dialog && this.#dialogContent(this._dialog);
    return html`<dialog class="modal ${content?.wide ? 'modal-wide' : ''}" aria-labelledby="dialog-title"
      aria-describedby=${ifDefined(content?.confirm ? 'dialog-description' : undefined)}
      aria-busy=${this._dialogBusy} @cancel=${this.#dismissDialog}>
      ${content ? keyed(this._dialog?.kind, html`
        <header class="dialog-head"><h2 id="dialog-title">${content.title}</h2></header>
        <div class="dialog-body">
          ${content.body}
          ${this._dialogError ? html`<p class="dialog-error error" role="alert">${this._dialogError}</p>` : nothing}
        </div>`) : nothing}
    </dialog>`;
  }

  #authorization(ability: MongoAbility, decide: Decide) {
    const selection = this._resource;
    const record = (selection?.type === 'Workspace' ? this._workspaces : this._projects)
      .find(row => row.id === selection?.id) ?? this._projects[0] ?? this._workspaces[0];
    const type = record && 'workspaceId' in record ? 'Project' : 'Workspace';
    const check = record ? decide('update', type, record) : undefined;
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
        <span class="pill mono">CASL</span>
      </div>
      <div class="body">
        ${keyed(this._layer, html`
          <div class="tab-enter">
            ${this.#permissionSource()}
            <details class="code-details">
              <summary>Resolved CASL rules</summary>
              <pre>${highlighted(json(ability.rules), 'json')}</pre>
            </details>
            <details class="code-details">
              <summary>Resource attributes${record ? ` · ${record.name}` : ''}</summary>
              <pre>${record ? highlighted(json(record), 'json') : 'Select a resource in the application.'}</pre>
            </details>
          </div>
        `)}
      </div>
    </section>`;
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
        <div class="brand"><div class="mark" aria-hidden="true">&lt;/&gt;</div><strong>CASL Playground</strong></div>
        <div class="group">
          <span class="runtime" role="status" data-state=${this._runtime}>${{
            starting: 'Starting browser runtime', ready: 'Service Worker active', error: 'Runtime unavailable',
          }[this._runtime]}</span>
          <select aria-label="Theme" @change=${(event: Event) => { this.theme = (event.target as HTMLSelectElement).value as typeof this.theme; }}>
            ${(['auto', 'light', 'dark'] as const).map(item => html`<option value=${item} ?selected=${this.theme === item}>${item === 'auto' ? 'System' : item[0].toUpperCase() + item.slice(1)}</option>`)}
          </select>
        </div>
      </div></header>
      <main class="main">
        <div class="intro"><div>
          <h1>Define permissions once. Enforce them everywhere.</h1>
          <p>Inspect the same CASL rules in the UI, API, and SQLite.</p>
        </div></div>
        <section class="scenario" aria-label="Authorization scenarios">
          <div class="tabs" aria-label="Scenarios">${scenarios.map(item => html`<button
            aria-pressed=${scenario.id === item.id} @click=${() => this.#tab('.scenario-info', () => { this.scenario = item.id; })}>${item.label}</button>`)}</div>
          <div class="scenario-info">
            ${keyed(scenario.id, html`<p class="tab-enter">${scenario.description}</p>`)}
            ${scenario.relationships ? html`<label>Relationship approach
              <select aria-label="Relationship approach" @change=${(event: Event) => { this.relationships = (event.target as HTMLSelectElement).value as RelationshipMode; }}>
                <option value="denormalized" ?selected=${this.relationships !== 'sql'}>Denormalized</option>
                <option value="sql" ?selected=${this.relationships === 'sql'}>SQL relations</option>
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
              this.#tab('.layout', () => { this._area = area; });
              this.#emit('inspector', { interaction: 'area', area });
            }}>${area}</button>`)}
        </div>
        <div class="layout">
          <section class="panel" data-active=${this._area === 'Application'} aria-labelledby="app-heading">
            <div class="panel-head"><h2 id="app-heading"><span aria-hidden="true">▦</span> Application</h2><small>Project manager</small></div>
            <div class="body">
              <div class="identity">
                <label>Acting as <select aria-label="Current user" @change=${(event: Event) => {
                  this.identity = (event.target as HTMLSelectElement).value;
                }}>${scenario.seed.identities.map(identity => html`<option value=${identity.id} ?selected=${identity.id === user.id}>${identity.name} (${identity.role})</option>`)}</select></label>
                <div class="group"><span class="pill good">${user.role}</span><span class="pill">${user.tenantId}</span></div>
              </div>
              ${this.#workspaceHierarchy(decide)}
            </div>
          </section>
          ${this.#authorization(ability, decide)}
          ${inspector({
            active: this._area === 'Inspector', ready: this.#ready, traces: this._traces, selected,
            detail: this._detail, apiBase: this.apiBase.replace(/\/+$/, ''), message: this._message,
            clear: () => { this.#clearHistory(); this.#emit('inspector', { interaction: 'clear' }); },
            openComposer: () => this.#openDialog({ kind: 'composer' }),
            replay: trace => this.#replay(trace),
            select: trace => { this._selected = trace.id; this._detail = 'Trace'; this.#emit('inspector', { interaction: 'select', requestId: trace.id }); },
            selectDetail: detail => { this.#tab('.request-content', () => { this._detail = detail; }); this.#emit('inspector', { interaction: 'request-detail', detail }); },
          })}
        </div>
        <footer class="tools">
          <small>Browser-local simulation · SQLite WASM · IndexedDB</small>
          <div class="group">
            <button aria-haspopup="dialog" ?disabled=${!this.#ready} @click=${() => this.#openDialog({ kind: 'reset', operation: 'reset' })}>Reset scenario</button>
            <button aria-haspopup="dialog" ?disabled=${!this.#ready} @click=${() => this.#openDialog({ kind: 'reset', operation: 'reset-all' })}>Reset session</button>
            <button ?disabled=${!this.#ready} @click=${() => this.#download()}>Download SQLite</button>
          </div>
        </footer>
      </main>
      ${this.#renderDialog()}
    </div>`;
  }
}

if (!customElements.get('casl-playground')) customElements.define('casl-playground', CaslPlayground);

declare global {
  interface HTMLElementTagNameMap {
    'casl-playground': CaslPlayground;
  }
}
