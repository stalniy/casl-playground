import { LitElement, html, nothing, type PropertyValues } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { header, type RuntimeState, type Theme } from './chrome';
import { execute, readResponse, type RequestDraft, type Selection } from './client';
import type { ScenarioId } from '../app/domain';
import { roles, type Identity, type UserDirectory } from '../app/domain';
import { aclType, aclTypes, policyAclType, presetPolicy } from '../app/use-case/presets';
import { defaultApiBase, traceMessage, type HttpTrace } from '../runtime/protocol';
import { connectRuntime } from '../runtime/register';
import { defaultConfig, defaultSchemas, defaultSeedSource, schemaBindings, userReferenceHelp } from '../app/use-case/defaults';
import { abilityFor, can, defaultPolicy } from '../app/use-case/policy';
import {
  ormNames, recordPath, recordsPath, useCaseIdentities,
  type Model, type Orm, type RecordData, type UseCase, type UseCaseConfig,
} from '../app/use-case/types';
import { RequestInspector, type ComposerDialog } from './request-inspector/controller';
import { requestInspectorStyles } from './request-inspector/styles';
import { confirmation, dialogActions, modal, syncDialog, type DialogActions, type DialogContent } from './dialog';
import { playgroundStyle } from './playground-style';
import { completionShortcutLabel } from './ability-editor';
import { theme } from './theme';
import { docsLink, scenarioDocsLink } from './shared/docs-link';
import { icon } from './shared/icon';
import { json } from './shared/json';
import { recordForm, recordValues, type RelationChoices, type RelationOptions } from './record-form';
import { useCaseStyles } from './use-case-style';

const workspaceTabs = ['Policy', 'Schema & seeds'] as const;
type WorkspaceTab = typeof workspaceTabs[number];
const rowActions = [
  { label: 'View', icon: 'view', permission: 'read', dialog: 'view' },
  { label: 'Edit', icon: 'edit', permission: 'update', dialog: 'record' },
  { label: 'Delete', icon: 'delete', permission: 'delete', dialog: 'delete' },
] as const;
type RowDialog = typeof rowActions[number]['dialog'];
type Dialog = ComposerDialog | { kind: 'apply' | 'restore' | 'user' }
  | { kind: RowDialog; row: RecordData; model: Model } | { kind: 'record'; row?: undefined; model?: Model };
type CaseSummary = { id: string; name: string };
const identities = useCaseIdentities;

export interface CaslObserveDetail {
  action: 'runtime';
  outcome: 'ready' | 'error';
  scenario: 'use-cases';
  relationships: 'sql';
}

export class CaslPlayground extends LitElement {
  static styles = [theme, playgroundStyle, requestInspectorStyles, useCaseStyles];
  static properties = {
    scenario: { reflect: true, useDefault: true },
    mode: { reflect: true, useDefault: true },
    theme: { reflect: true, useDefault: true },
    session: { type: String },
    apiBase: { attribute: 'api-base', useDefault: true },
    workerUrl: { attribute: 'worker-url' },
    workerScope: { attribute: 'worker-scope' },
    identity: { reflect: true, useDefault: true },
  };

  scenario = 'actions';
  mode: 'full' | 'compact' = 'full';
  theme: Theme = 'auto';
  session?: string;
  apiBase = defaultApiBase;
  workerUrl?: string;
  workerScope?: string;
  identity = identities[0].id;

  readonly #instance = `embed-${crypto.randomUUID()}`;
  #runtime: RuntimeState = 'starting';
  #runtimeError = '';
  #attempt = 0;
  #listener?: AbortController;
  #load?: AbortController;
  #cases: CaseSummary[] = [];
  #users: Identity[] = identities;
  #tenants: string[] = [];
  #current?: UseCase;
  #draft = defaultConfig();
  #policyDraft = '';
  #policyChoice: 'preserve' | 'draft' | 'default' = 'preserve';
  #draftPreset: ScenarioId = 'actions';
  #modelName = '';
  #rows: RecordData[] = [];
  #relatedRows: RelationOptions = {};
  #loading = false;
  #busy = false;
  #initialized = false;
  #tab: WorkspaceTab = 'Policy';
  #dialog?: Dialog;
  #choices: RelationChoices = {};
  #relationOptions: RelationOptions = {};
  #error = '';
  #status = '';
  #statusTimer?: ReturnType<typeof setTimeout>;
  #dialogError = '';

  readonly #inspector = new RequestInspector({
    apiBase: () => this.apiBase.replace(/\/+$/, ''),
    selection: () => this.#selection,
    ready: () => this.#ready && !!this.#current,
    initialDraft: () => ({ method: 'GET', path: this.#current && this.#model ? recordsPath(this.#current.id, this.#model.name) : '/use-cases' }),
    update: () => this.requestUpdate(),
    emit: detail => this.dispatchEvent(new CustomEvent('casl-inspector', { detail, bubbles: true, composed: true })),
    observe: () => undefined,
    transitionDetail: change => change(),
    composer: () => this.#dialog?.kind === 'composer' ? this.#dialog : undefined,
    openComposer: dialog => this.#openDialog(dialog),
    updateComposer: dialog => { this.#dialog = dialog; this.requestUpdate(); },
    closeComposer: () => this.#dismiss(),
    setError: message => { this.#dialogError = message; this.requestUpdate(); },
    invalid: () => undefined,
    listUsers: async () => this.#users,
    send: (draft, operation, selection) => this.#request(draft, operation, selection),
    refresh: () => this.#refresh(),
    download: response => this.#download(response),
  });

  get #session() { return this.session ?? this.#instance; }
  get #ready() { return this.#runtime === 'ready'; }

  get #selection(): Selection {
    return { session: this.#session, identity: this.identity, scenario: 'use-cases',
      relationships: this.#current?.relationshipApproach ?? 'sql' };
  }

  get #model() { return this.#current?.models.find(model => model.name === this.#modelName); }
  get #preferenceKey() { return `casl-playground:open-case:${this.apiBase}:${this.#session}`; }

  connectedCallback() {
    super.connectedCallback();
    this.#listener = new AbortController();
    navigator.serviceWorker?.addEventListener('message', this.#receive, { signal: this.#listener.signal });
    navigator.serviceWorker?.addEventListener('controllerchange', this.#controllerChanged, { signal: this.#listener.signal });
    if (this.hasUpdated) void this.#start();
  }

  disconnectedCallback() {
    this.#listener?.abort();
    this.#attempt++;
    this.#load?.abort();
    this.#inspector.cancelSend();
    this.#clearStatus();
    super.disconnectedCallback();
  }

  protected updated(changed: PropertyValues<this>) {
    const apiChanged = changed.has('apiBase');
    const sessionChanged = changed.has('session');
    if ((apiChanged || sessionChanged) && this.#initialized) {
      this.#inspector.clear();
      this.#newCase();
    }
    if (this.isConnected && (!this.#attempt || apiChanged || changed.has('workerUrl') || changed.has('workerScope'))) {
      void this.#start();
    } else if (this.#ready && sessionChanged) {
      void this.#initialize();
    } else if (this.#ready && changed.has('identity') && this.#current) {
      this.#inspector.selectionChanged();
      this.#rows = [];
      void this.#refresh();
    }
    // Set the value after Lit has rendered the options, including the custom policy option.
    const preset = this.renderRoot.querySelector<HTMLSelectElement>('#acl-type');
    if (preset) preset.value = this.#selectedPreset ?? '';
    syncDialog(this.renderRoot, !!this.#dialog);
  }

  #controllerChanged = () => {
    if (this.#runtime === 'ready') void this.#start();
  };

  async #start() {
    const attempt = ++this.#attempt;
    this.#runtime = 'starting';
    this.#runtimeError = '';
    this.requestUpdate();
    try {
      await connectRuntime({ apiBase: this.apiBase, workerUrl: this.workerUrl, workerScope: this.workerScope });
      if (attempt !== this.#attempt) return;
      this.#runtime = 'ready';
      this.dispatchEvent(new CustomEvent('casl-ready', {
        bubbles: true, composed: true, detail: { scenario: 'use-cases', session: this.#session },
      }));
    } catch (error) {
      if (attempt !== this.#attempt) return;
      this.#runtime = 'error';
      this.#runtimeError = error instanceof Error ? error.message : String(error);
    }
    this.dispatchEvent(new CustomEvent<CaslObserveDetail>('casl-observe', {
      bubbles: true, composed: true,
      detail: { action: 'runtime', outcome: this.#runtime, scenario: 'use-cases', relationships: 'sql' },
    }));
    this.requestUpdate();
    if (this.#ready) void this.#initialize();
  }

  #receive = (event: MessageEvent) => {
    if (event.data?.type !== traceMessage) return;
    const trace = event.data.trace as HttpTrace;
    if (this.#inspector.capture(trace)) {
      this.dispatchEvent(new CustomEvent('casl-request', { detail: { session: trace.session, trace }, bubbles: true, composed: true }));
    }
  };

  #request(draft: RequestDraft, operation?: string, selection = this.#selection, signal?: AbortSignal) {
    return execute(this.apiBase, selection, {
      ...draft, headers: { ...draft.headers, ...(operation ? { 'x-playground-operation': operation } : {}) },
    }, signal, id => this.#inspector.track(id));
  }

  #json<T>(draft: RequestDraft, operation?: string, signal?: AbortSignal) {
    return this.#request(draft, operation, this.#selection, signal).then(readResponse<T>);
  }

  #clearStatus() {
    clearTimeout(this.#statusTimer);
    this.#statusTimer = undefined;
    this.#status = '';
  }

  #showStatus(message: string) {
    this.#clearStatus();
    this.#status = message;
    this.#statusTimer = setTimeout(() => {
      this.#clearStatus();
      this.requestUpdate();
    }, 5000);
  }

  async #work(action: () => Promise<void>, inDialog = false) {
    if (this.#busy || !this.#ready) return;
    this.#busy = true;
    this.#error = '';
    this.#dialogError = '';
    this.#clearStatus();
    this.requestUpdate();
    try {
      await action();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (inDialog) this.#dialogError = message;
      else this.#error = message;
    } finally {
      this.#busy = false;
      this.requestUpdate();
    }
  }

  async #initialize() {
    await this.#work(async () => {
      const directory = await this.#json<UserDirectory>({ method: 'GET', path: '/use-cases/users' });
      this.#users = directory.users;
      this.#tenants = directory.tenants;
      if (!this.#users.some(user => user.id === this.identity) && this.#users[0]) {
        this.#setIdentity(this.#users[0]);
      }
      this.#cases = await this.#json<CaseSummary[]>({ method: 'GET', path: '/use-cases' });
      this.#initialized = true;
      if (this.#current) return;
      const previous = localStorage.getItem(this.#preferenceKey);
      const next = this.#cases.find(item => item.id === previous) ?? this.#cases[0];
      if (next) {
        await this.#openCase(next.id);
      } else {
        const useCase = await this.#json<UseCase>({
          method: 'POST', path: '/use-cases/starter', body: json({ type: aclType(this.scenario) ?? 'actions' }),
        });
        this.#activate(useCase);
        await this.#refresh();
      }
    });
  }

  #remember(useCase: UseCase) {
    this.#current = useCase;
    this.#policyDraft = useCase.policy;
    this.#policyChoice = 'preserve';
    if (!this.#cases.some(item => item.id === useCase.id)) this.#cases = [...this.#cases, { id: useCase.id, name: useCase.config.name }];
    else this.#cases = this.#cases.map(item => item.id === useCase.id ? { ...item, name: useCase.config.name } : item);
    localStorage.setItem(this.#preferenceKey, useCase.id);
  }

  async #openCase(id: string) {
    if (id === this.#current?.id) return;
    const useCase = await this.#json<UseCase>({ method: 'GET', path: `/use-cases/${id}` });
    this.#activate(useCase);
    await this.#refresh();
  }

  #activate(useCase: UseCase) {
    this.#remember(useCase);
    const { config } = useCase;
    const { orm, source, seed } = config;
    const legacyDefault = source === defaultSchemas[orm] && seed.mode === 'generated' && seed.source.trim() === '{}';
    this.#draft = { ...config, seed: legacyDefault ? { ...seed, source: defaultSeedSource(orm) } : seed };
    this.#tab = 'Policy';
    this.#rows = [];
    this.#modelName = useCase.models.find(model => model.operations.includes('delete'))?.name ?? useCase.models[0]?.name ?? '';
  }

  #newCase() {
    this.#load?.abort();
    this.#current = undefined;
    this.#draft = defaultConfig();
    this.#draftPreset = aclType(this.scenario) ?? 'actions';
    this.#policyDraft = '';
    this.#policyChoice = 'preserve';
    this.#rows = [];
    this.#modelName = '';
    this.#error = '';
    this.#clearStatus();
    this.#tab = 'Policy';
    this.requestUpdate();
  }

  async #refresh() {
    this.#load?.abort();
    this.#relatedRows = {};
    this.#rows = [];
    const active = this.#current;
    const model = this.#model;
    if (!active || !model) {
      this.#loading = false;
      return;
    }
    const controller = new AbortController();
    this.#load = controller;
    this.#loading = true;
    this.requestUpdate();
    try {
      const records = await this.#json<RecordData[]>({
        method: 'GET', path: recordsPath(active.id, model.name),
      }, 'list-records', controller.signal);
      if (controller.signal.aborted) return;
      this.#rows = records;
      const targets = [...new Set(model.relations.map(relation => relation.target))];
      const related = await Promise.all(targets.map(async target => {
        if (target === model.name) return [target, records] as const;
        const response = await this.#request({
          method: 'GET', path: recordsPath(active.id, target),
        }, 'list-related-records', this.#selection, controller.signal);
        if (response.status === 403 || response.status === 405) return [target, []] as const;
        return [target, await readResponse<RecordData[]>(response)] as const;
      }));
      if (!controller.signal.aborted) this.#relatedRows = Object.fromEntries(related);
    } catch (error) {
      if (!controller.signal.aborted) {
        this.#error = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (!controller.signal.aborted) {
        this.#loading = false;
        this.requestUpdate();
      }
    }
  }

  #selectModel(name: string) {
    this.#modelName = name;
    this.#rows = [];
    this.#error = '';
    void this.#refresh();
  }

  #setIdentity(identity: Identity) {
    this.identity = identity.id;
    this.dispatchEvent(new CustomEvent('casl-identity-change', {
      detail: { session: this.#session, identity }, bubbles: true, composed: true,
    }));
  }

  async #apply() {
    await this.#work(async () => {
      const id = this.#current?.id ?? crypto.randomUUID();
      const options = {
        config: this.#draft,
        revision: this.#current?.revision,
        confirmed: !!this.#current,
        defaultPolicy: this.#policyChoice === 'default',
        policy: this.#policyChoice === 'draft' ? this.#policyDraft : undefined,
        preset: !this.#current ? this.#draftPreset : this.#activePreset,
      };
      const useCase = await this.#json<UseCase>({ method: 'PUT', path: `/use-cases/${id}`, body: json(options) });
      this.#dialog = undefined;
      this.#activate(useCase);
      await this.#refresh();
      this.#showStatus('Use case saved and applied.');
    }, true);
  }

  get #activePreset() {
    const active = this.#current;
    return active && (policyAclType(active.policy) ?? (active.policy === defaultPolicy(active.models) ? 'actions' : undefined));
  }

  get #selectedPreset() { return this.#current ? this.#activePreset : this.#draftPreset; }

  #selectPreset(type: ScenarioId) {
    if (this.#current) void this.#savePolicy(false, presetPolicy(type, this.#current.models));
    else {
      this.#draftPreset = type;
      this.requestUpdate();
    }
  }

  async #selectApproach(approach: 'denormalized' | 'sql') {
    const active = this.#current;
    if (!active?.relationshipApproach) return;
    await this.#work(async () => {
      const useCase = await this.#json<UseCase>({ method: 'PUT', path: `/use-cases/${active.id}/approach`,
        body: json({ approach }) });
      this.#remember(useCase);
      await this.#refresh();
    });
  }

  async #savePolicy(restore = false, source = this.#policyDraft) {
    const active = this.#current;
    if (!active) return;
    await this.#work(async () => {
      const path = `/use-cases/${active.id}/policy`;
      const activePreset = this.#activePreset;
      const useCase = await this.#json<UseCase>(restore && !activePreset ? { method: 'DELETE', path }
        : { method: 'PUT', path, body: json({ source: restore && activePreset ? presetPolicy(activePreset, active.models) : source }) });
      this.#remember(useCase);
      this.#dialog = undefined;
      await this.#refresh();
      this.#showStatus(restore ? 'Default policy restored.' : 'Policy applied.');
    }, restore);
  }

  async #import(file?: File) {
    if (!file) return;
    await this.#work(async () => {
      const useCase = await this.#json<UseCase>({ method: 'POST', path: '/use-cases/import', binary: file });
      this.#activate(useCase);
      await this.#refresh();
      this.#showStatus('Use case imported.');
    });
  }

  async #download(response: Response) {
    if (!response.ok) await readResponse(response);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.#current?.config.name.replace(/[^\w-]+/g, '-') ?? 'use-case'}.sqlite`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  #export() {
    return this.#work(async () => {
      if (this.#current) await this.#download(await this.#request({ method: 'GET', path: `/use-cases/${this.#current.id}/database` }));
    });
  }

  #openDialog(dialog: Dialog) {
    const fromDetails = this.#dialog?.kind === 'view';
    this.#dialog = dialog;
    this.#dialogError = '';
    this.#choices = {};
    this.#relationOptions = {};
    if (dialog.kind === 'record') void this.#loadRelationOptions(dialog);
    this.requestUpdate();
    if (fromDetails) void this.updateComplete.then(() => {
      if (this.#dialog !== dialog) return;
      this.renderRoot.querySelector<HTMLElement>('dialog[open] [autofocus], dialog[open] input')?.focus();
    });
  }

  #dismiss(event?: Event) {
    event?.preventDefault();
    if (this.#busy) return;
    this.#dialog = undefined;
    this.requestUpdate();
  }

  async #openRecord(model: Model, row: RecordData, kind: RowDialog) {
    await this.#work(async () => {
      if (!this.#current) return;
      const record = await this.#json<RecordData>({ method: 'GET', path: recordPath(this.#current.id, model, row) }, 'read-record');
      this.#openDialog({ kind, row: record, model });
      if (kind === 'view') {
        const active = this.#current;
        await Promise.all([...new Set(model.relations.filter(relation => relation.cardinality === 'many')
          .map(relation => relation.target))].map(async target => {
          try {
            const records = await this.#json<RecordData[]>({
              method: 'GET', path: recordsPath(active.id, target),
            }, 'list-related-records');
            if (this.#current === active) this.#relatedRows = { ...this.#relatedRows, [target]: records };
          } catch {
            if (this.#current === active) this.#relatedRows = { ...this.#relatedRows, [target]: [] };
          }
          this.requestUpdate();
        }));
      }
    });
  }

  async #mutate(method: 'POST' | 'PATCH' | 'DELETE', model: Model, row?: RecordData, values?: RecordData) {
    await this.#work(async () => {
      if (!this.#current) return;
      const path = row ? recordPath(this.#current.id, model, row) : recordsPath(this.#current.id, model.name);
      const submitted = method === 'POST' && this.#current.relationshipApproach && model.name === 'Project'
        ? { ...values, projectAdminIds: [] } : values;
      try {
        const response = await this.#request({ method, path, body: submitted && json(submitted) }, 'write-record');
        this.#inspector.select(response.headers.get('x-request-id') ?? undefined);
        await readResponse(response);
        this.#dialog = undefined;
        this.#showStatus(method === 'POST' ? 'Record created.' : method === 'PATCH' ? 'Record updated.' : 'Record deleted.');
      } finally {
        await this.#refresh();
      }
    }, true);
  }

  async #editChild(model: Model, row: RecordData, values: RecordData) {
    await this.#mutate('PATCH', model, row, values);
  }

  async #loadRelationOptions(dialog: Dialog) {
    const active = this.#current;
    const model = dialog.kind === 'record' && dialog.model ? dialog.model : this.#model;
    if (!active || !model) return;
    const related = model.relations.filter(relation => relation.cardinality !== 'many').flatMap(relation => {
      const target = active.models.find(item => item.name === relation.target)!;
      return [target.name, ...target.relations.map(link => link.target)];
    });
    await Promise.all([...new Set(related)].map(async target => {
      let options: RecordData[] = [];
      try {
        options = await this.#json<RecordData[]>({
          method: 'GET', path: recordsPath(active.id, target),
        }, 'list-related-records');
      } catch {
        // A denied listing leaves the related select without readable candidates.
      }
      if (this.#dialog !== dialog) return;
      this.#relationOptions = { ...this.#relationOptions, [target]: options };
      this.requestUpdate();
    }));
  }

  #setDraft(change: Partial<UseCaseConfig>) {
    this.#draft = { ...this.#draft, ...change };
    this.requestUpdate();
  }

  #loadDefaultSchema(orm: Orm) {
    const { seed, orm: previousOrm } = this.#draft;
    const useDefaultSeeds = seed.source === defaultSeedSource(previousOrm) ||
      (seed.mode === 'generated' && seed.source.trim() === '{}');
    this.#setDraft({
      orm, source: defaultSchemas[orm],
      seed: useDefaultSeeds ? { ...seed, source: defaultSeedSource(orm) } : seed,
    });
  }

  #renderSchema() {
    const { orm, name, source, seed } = this.#draft;
    const manual = seed.mode === 'manual';
    const seedSource = manual ? seed.source : source === defaultSchemas[orm] ? defaultSeedSource(orm) : undefined;
    return html`<form
        class="case-editor"
        @submit=${(event: SubmitEvent) => { event.preventDefault(); this.#openDialog({ kind: 'apply' }); }}
      >
        <div class="group">
          <label>Use case name<input
              required
              maxlength="100"
              .value=${name}
              @input=${(event: Event) => this.#setDraft({ name: (event.target as HTMLInputElement).value })}
            ></label>
          <label>ORM<select
              @change=${(event: Event) => {
              const orm = (event.target as HTMLSelectElement).value as Orm;
              this.#loadDefaultSchema(orm);
            }}
            >${Object.entries(ormNames).map(([id, label]) => html`<option
                value=${id}
                ?selected=${orm === id}
              >${label}</option>`)}</select></label>
        </div>
        <div class="code-field">
          <span>Schema source</span>
          <casl-ability-editor
            .value=${source}
            .editorLabel=${'Schema source'}
            .orm=${orm}
            @ability-input=${(event: CustomEvent<string>) => this.#setDraft({ source: event.detail })}
          ></casl-ability-editor>
        </div>
        <p
          class="meta"
          id="schema-help"
        >Write JavaScript using ${schemaBindings[orm]}. Export each model by its CASL subject name.
          You can also export a SQLite migration string as <code>migration</code>. Press ${completionShortcutLabel} for suggestions.</p>
        <details class="meta"><summary>Reference a built-in User</summary>
          <p>Use the reserved <code>users(id)</code> table. User has id, name, role, and tenantId and is read-only in record CRUD.</p>
          <pre>${userReferenceHelp[orm]}</pre>
          <p>Manual seed JSON may include <code>User</code> rows with explicit IDs.</p>
        </details>
        <div class="group"><button
            type="button"
            @click=${() => this.#loadDefaultSchema(orm)}
          >Load default schema</button>${docsLink('advanced/ability-to-database-query/', 'Filter records with CASL')}</div>
        <label>Seed records<select
            @change=${(event: Event) => this.#setDraft({ seed: { ...seed, mode: (event.target as HTMLSelectElement).value as typeof seed.mode } })}
          >
            <option
              value="generated"
              ?selected=${seed.mode === 'generated'}
            >Generate sample records</option>
            <option value="manual" ?selected=${seed.mode === 'manual'}>Enter seed JSON</option>
          </select></label>
      ${seedSource !== undefined ? html`<label>Seed JSON by model<textarea
          .value=${seedSource}
          ?readonly=${!manual}
          ?required=${manual}
          spellcheck="false"
          @input=${(event: Event) => this.#setDraft({ seed: { ...seed, source: (event.target as HTMLTextAreaElement).value } })}
        ></textarea></label>` : nothing}
      ${this.#current ? html`<label>Policy after applying<select
            @change=${(event: Event) => {
            this.#policyChoice = (event.target as HTMLSelectElement).value as 'preserve' | 'draft' | 'default';
            this.requestUpdate();
          }}
          >
            <option
              value="preserve"
              ?selected=${this.#policyChoice === 'preserve'}
            >Keep current policy</option>
            <option
              value="draft"
              ?selected=${this.#policyChoice === 'draft'}
            >Use policy editor draft</option>
            <option
              value="default"
              ?selected=${this.#policyChoice === 'default'}
            >Generate default policy</option>
          </select></label>` : nothing}
        <div class="group"><button
            class="primary"
            ?disabled=${!this.#ready || this.#busy || !source.trim()}
          >Save and apply</button></div>
      </form>`;
  }

  #renderPolicy() {
    const selected = this.#selectedPreset;
    const customPolicyOption = selected
      ? nothing
      : html`<option value="" disabled>Custom policy</option>`;
    const selector = html`
      <div class="group policy-preset">
        <div>
          <label>
            ACL type
            <select
              id="acl-type"
              ?disabled=${!this.#ready || this.#busy}
              @change=${(event: Event) => {
              const select = event.target as HTMLSelectElement;
              const type = aclType(select.value);
              select.value = selected ?? '';
              if (type) this.#selectPreset(type);
            }}
            >
              ${customPolicyOption}
              ${Object.entries(aclTypes).map(([id, label]) =>
                html`<option value=${id}>${label}</option>`)
              }
            </select>
          </label>
        </div>
        ${selected ? scenarioDocsLink(selected, 'denormalized') : nothing}
        ${this.#current?.relationshipApproach ? html`<label>Relationship approach<select
              ?disabled=${this.#busy || !this.#ready}
              @change=${(event: Event) => void this.#selectApproach((event.target as HTMLSelectElement).value as 'denormalized' | 'sql')}
            ><option
                value="denormalized"
                ?selected=${this.#current.relationshipApproach === 'denormalized'}
              >Denormalized</option>
              <option
                value="sql"
                ?selected=${this.#current.relationshipApproach === 'sql'}
              >SQL relations</option></select></label>` : nothing}
      </div>
    `;
    if (!this.#current) return html`${selector}<p class="meta">Apply a schema to edit this ability.</p>
      <button @click=${() => { this.#tab = 'Schema & seeds'; this.requestUpdate(); }}>Open Schema &amp; seeds</button>`;
    return html`
      <form
        class="case-editor"
        @submit=${(event: SubmitEvent) => { event.preventDefault(); void this.#savePolicy(); }}
      >
        ${selector}
        <div class="code-field">
          <div class="group space-between">
            <span>CASL policy</span>
            ${docsLink('guide/define-rules/', 'Define CASL rules')}
          </div>
          <casl-ability-editor
            .value=${this.#policyDraft}
            .editorLabel=${'CASL policy'}
            .models=${this.#current.models}
            @ability-input=${(event: CustomEvent<string>) => { this.#policyDraft = event.detail; this.requestUpdate(); }}
          ></casl-ability-editor>
        </div>
        <p class="meta">Use <code>rulesFor(user: User)</code> with <code>can</code>, <code>cannot</code>, and model names from the schema.
          Press ${completionShortcutLabel} for suggestions.</p>
        <div class="group">
          <button
            class="primary"
            ?disabled=${this.#busy || !this.#ready || !this.#policyDraft.trim()}
          >Apply policy</button>
          <button
            type="button"
            ?disabled=${this.#busy || !this.#ready}
            @click=${() => this.#openDialog({ kind: 'restore' })}
          >Restore default policy</button>
        </div>
      </form>
    `;
  }

  #renderApplication() {
    const active = this.#current;
    const model = this.#model;
    if (!active) return html`<p class="empty">Apply a schema to open the generated application.</p>`;
    if (!model) return html`<p class="empty">The active schema has no exposed models.</p>`;
    const ability = abilityFor(active.policy, this.identity, this.#users, active.relationshipApproach);
    const fields = model.fields.filter(field => !model.relations.some(relation =>
      relation.fields.indexOf(field.name) > 0)).slice(0, 5);
    const canCreate = model.operations.includes('create') && can(ability, 'create', model);
    const display = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value);
    const keyedRow = (record: RecordData) => model.key.length > 0 && model.key.every(key => record[key] != null);
    return html`
      <div class="group">
        <label>Model<select
            @change=${(event: Event) => this.#selectModel((event.target as HTMLSelectElement).value)}
            ?disabled=${this.#busy}
          >${active.models.map(item => html`<option
              value=${item.name}
              ?selected=${item === model}
            >${item.name}</option>`)}</select></label>
        <div class="identity-control">
          <label>
            Acting identity
            <select
              ?disabled=${this.#busy}
              @change=${(event: Event) => {
                const identity = this.#users.find(item => item.id === (event.target as HTMLSelectElement).value);
                if (identity) this.#setIdentity(identity);
              }}
            >${this.#users.map(identity => html`
              <option value=${identity.id} ?selected=${identity.id === this.identity}>
                ${identity.name} (${identity.role})
              </option>
            `)}</select>
          </label>
          <button
            type="button"
            class="add-user"
            aria-label="Add user"
            title="Add user"
            ?disabled=${this.#busy || !this.#ready}
            @click=${() => this.#openDialog({ kind: 'user' })}
          >+</button>
        </div>
        ${model.operations.includes('create') ? html`<button
            class="primary case-switch"
            ?disabled=${!canCreate || this.#busy || !this.#ready}
            title=${canCreate ? '' : 'The active identity cannot create this model'}
            @click=${() => this.#openDialog({ kind: 'record' })}
          >Create ${model.name}</button>` : nothing}
      </div>
      ${model.reason ? html`<p class="meta">${model.reason}</p>` : nothing}
      ${active.warnings.length ? html`<details class="meta">
          <summary>Some sample records could not be generated</summary>
          <ul>${active.warnings.map(warning => html`<li>${warning}</li>`)}</ul>
        </details>` : nothing}
      ${this.#loading ? html`<p class="empty" role="status">Loading records…</p>`
        : this.#rows.length ? html`<div
            class="table-scroll"
            tabindex="0"
            aria-label=${`${model.name} records`}
          >
            <table class="case-table">
              <thead><tr>${fields.map(field => html`<th scope="col">${field.name}</th>`)}
                  ${active.relationshipApproach && model.name === 'Project' ? html`<th scope="col">Manager members</th>` : nothing}
                  ${model.key.length ? html`<th
                      class="row-actions"
                      scope="col"
                    >Actions</th>` : nothing}</tr></thead>
              <tbody>${this.#rows.map(record => html`<tr>
                  ${fields.map(field => {
              const relation = model.relations.find(item => item.cardinality !== 'many' && item.fields[0] === field.name);
              const target = relation && active.models.find(item => item.name === relation.target);
              const related = relation && target && relation.fields.every(name => record[name] != null)
                ? this.#relatedRows[target.name]?.find(row => relation.fields.every((name, index) =>
                  row[relation.targetFields[index]] === record[name])) : undefined;
              const fallback = relation ? relation.fields.map(name => display(record[name])).join(' · ') : display(record[field.name]);
              const label = related && ['name', 'title', 'summary', 'description']
                .map(name => related[name]).find(value => typeof value === 'string' && value.trim());
              const text = typeof label === 'string' ? label : fallback;
              const canOpen = target && related && target.operations.includes('read') &&
                target.key.length > 0 && target.key.every(key => related[key] != null);
              return html`<td>${canOpen ? html`<button
                  type="button" class="relation-link" aria-haspopup="dialog"
                  title=${text} ?disabled=${this.#busy}
                  @click=${() => this.#openRecord(target, related, 'view')}
                >${text}</button>` : related ? html`<span
                    class="relation-label"
                    title=${text}
                  >${text}</span>` : text}</td>`;
            })}
                  ${active.relationshipApproach && model.name === 'Project' ? html`<td>
                      ${(Array.isArray(record.memberships) ? record.memberships as RecordData[] : []).map(member => html`<span>
                          ${this.#users.find(user => user.id === member.userId)?.name ?? member.userId}
                          ${this.#canManageProject(ability, record) ? html`<button
                              type="button"
                              class="danger"
                              ?disabled=${this.#busy}
                              aria-label=${`Remove ${member.userId}`}
                              @click=${() => void this.#mutateMembership(record, String(member.userId), false)}
                            >Remove</button>` : nothing}
                        </span>`)}
                      ${this.#canManageProject(ability, record) ? html`<select
                          aria-label=${`Add manager to ${record.name}`}
                          @change=${(event: Event) => {
                  const select = event.target as HTMLSelectElement;
                  if (select.value) void this.#mutateMembership(record, select.value, true);
                }}
                        ><option value="">Add manager…</option>
                          ${this.#users.filter(user => user.tenantId === record.tenantId &&
                  !(Array.isArray(record.memberships) && (record.memberships as RecordData[]).some(member => member.userId === user.id)))
                  .map(user => html`<option value=${user.id}>${user.name}</option>`)}</select>` : nothing}
                    </td>` : nothing}
            ${model.key.length ? html`<td class="row-actions">${keyedRow(record)
              ? html`<div class="row-action-buttons">${rowActions.filter(action => model.operations.includes(action.permission)).map(action => {
                const allowed = can(ability, action.permission, model, record);
                return html`<button
                    class=${action.icon === 'delete' ? 'danger' : ''}
                    type="button"
                    aria-haspopup="dialog"
                    aria-label=${action.label}
                    title=${allowed ? action.label : `${action.label} unavailable for this identity`}
                    ?disabled=${this.#busy || !allowed}
                    @click=${() => this.#openRecord(model, record, action.dialog)}
                  >${icon(action.icon)}</button>`;
              })}</div>`
              : html`<small>No identifier</small>`}</td>` : nothing}
                </tr>`)}</tbody>
            </table></div>` : html`<p class="empty">No records are visible to this identity.</p>`}
      `;
  }

  #canManageProject(ability: ReturnType<typeof abilityFor>, project: RecordData) {
    const active = this.#current;
    const workspace = this.#relatedRows.Workspace?.find(row => row.id === project.workspaceId);
    const model = active?.models.find(item => item.name === 'Workspace');
    return !!(workspace && model && can(ability, 'update', model, workspace) &&
      workspace.tenantId === project.tenantId);
  }

  async #mutateMembership(project: RecordData, userId: string, member: boolean) {
    const active = this.#current;
    if (!active) return;
    await this.#work(async () => {
      try {
        const response = await this.#request({ method: 'PATCH',
          path: `/use-cases/${active.id}/projects/${encodeURIComponent(String(project.id))}/memberships`,
          body: json({ userId, member }) }, 'edit-membership');
        this.#inspector.select(response.headers.get('x-request-id') ?? undefined);
        await readResponse(response);
        this.#showStatus(member ? 'Manager added.' : 'Manager removed.');
      } finally {
        await this.#refresh();
      }
    });
  }

  #renderRecordDetails(model: Model, row: RecordData, view: DialogActions): DialogContent {
    const ability = abilityFor(this.#current!.policy, this.identity, this.#users, this.#current!.relationshipApproach);
    const collections = model.relations.filter(relation => relation.cardinality === 'many').map(relation => {
      const child = this.#current!.models.find(item => item.name === relation.target)!;
      const candidates = this.#relatedRows[child.name];
      const members = candidates?.filter(record => relation.fields.every((field, index) =>
        record[relation.targetFields[index]] === row[field])) ?? [];
      const writable = child.operations.includes('update');
      const clearable = relation.targetFields.every(name => child.fields.find(field => field.name === name)?.nullable);
      const label = (record: RecordData) => String(record.name ?? record.title ?? child.key.map(key => record[key]).join(' · '));
      const values = Object.fromEntries(relation.targetFields.map((field, index) => [field, row[relation.fields[index]]]));
      return html`<section class="record-collection"><h3>${relation.name}</h3>
        ${!candidates ? html`<p>Loading related records…</p>` : members.length
          ? html`<ul>${members.map(member => html`<li>
              <button
                type="button"
                class="relation-link"
                @click=${() => void this.#openRecord(child, member, 'view')}
              >${label(member)}</button>
              ${writable && clearable && can(ability, 'update', child, member) ? html`<button
                  type="button"
                  ?disabled=${view.busy}
                  @click=${() => void this.#editChild(child, member,
                  Object.fromEntries(relation.targetFields.map(field => [field, null])))}
                >Disconnect</button>` : nothing}
            </li>`)}</ul>` : html`<p>No readable related records.</p>`}
          ${child.operations.includes('create') && can(ability, 'create', child) ? html`<button
              type="button"
              ?disabled=${view.busy}
              @click=${() => {
            const link = child.relations.find(item => item.cardinality !== 'many' && item.target === model.name &&
              item.fields.every((field, index) => field === relation.targetFields[index]));
            this.#openDialog({ kind: 'record', model: child });
            if (link) this.#choices = { ...this.#choices, [`record:relation:${link.name}`]:
              JSON.stringify(relation.fields.map(field => row[field])) };
          }}
            >Create ${child.name}</button>` : nothing}
          ${writable && candidates ? html`<select
              aria-label=${`Connect ${child.name} to ${model.name}`}
              ?disabled=${view.busy}
              @change=${(event: Event) => {
            const select = event.target as HTMLSelectElement;
            const candidate = candidates[Number(select.value)];
            if (candidate) void this.#editChild(child, candidate, values);
            select.value = '';
          }}
            ><option value="">Connect or move a readable ${child.name}…</option>
              ${candidates.map((candidate, index) =>
            members.includes(candidate) || !can(ability, 'update', child, candidate) ? nothing
              : html`<option value=${String(index)}>${label(candidate)}</option>`)}</select>` : nothing}
        </section>`;
    });
    return {
      title: `${model.name} details`,
      body: html`<div class="record-details">
          <dl>${model.fields.map(field => html`<dt>${field.name}</dt>
            <dd>${typeof row[field.name] === 'string' ? row[field.name] : JSON.stringify(row[field.name])}</dd>`)}</dl>
          ${collections}
          <div class="dialog-actions">
            <button type="button" autofocus @click=${() => view.dismiss()}>Close</button>
            ${model.operations.includes('update') ? html`<button
                class="primary"
                ?disabled=${view.busy || !can(ability, 'update', model, row)}
                @click=${() => this.#openDialog({ kind: 'record', row, model })}
              >Edit</button>` : nothing}
            ${model.operations.includes('delete') ? html`<button
                class="danger"
                ?disabled=${view.busy || !can(ability, 'delete', model, row)}
                @click=${() => this.#openDialog({ kind: 'delete', row, model })}
              >Delete</button>` : nothing}
          </div>
        </div>`,
    };
  }

  #renderDialog(view: DialogActions): DialogContent | undefined {
    const dialog = this.#dialog;
    const model = dialog && 'model' in dialog && dialog.model ? dialog.model : this.#model;
    switch (dialog?.kind) {
      case 'apply':
        return {
          title: this.#current ? 'Rebuild this database?' : 'Apply this schema?',
          confirm: true,
          body: confirmation(view, this.#current
            ? 'Applying these changes rebuilds this database from the selected seeds. Use schema code you trust.'
            : 'The Service Worker runs this JavaScript to build the SQLite database. Use schema code you trust.',
          this.#current ? 'Rebuild database' : 'Apply schema', () => void this.#apply()),
        };
      case 'restore':
        return {
          title: 'Restore the default policy?', confirm: true,
          body: confirmation(view, 'Replace the edited policy with the defaults for this schema.', 'Restore policy', () => void this.#savePolicy(true)),
        };
      case 'user':
        return {
          title: 'Add a user',
          body: html`<form @submit=${(event: SubmitEvent) => {
            event.preventDefault();
            const form = event.currentTarget as HTMLFormElement;
            const values = new FormData(form);
            const name = values.get('name');
            const role = roles.find(value => value === values.get('role'));
            const tenantId = values.get('tenantId');
            if (typeof name !== 'string' || !role || typeof tenantId !== 'string') {
              this.#dialogError = 'Enter a name and choose a predefined role and tenant.';
              this.requestUpdate();
              return;
            }
            void this.#work(async () => {
              const user = await this.#json<Identity>({
                method: 'POST', path: '/use-cases/users', body: json({ name, role, tenantId }),
              });
              this.#users = [...this.#users, user];
              this.#dialog = undefined;
              this.#setIdentity(user);
              this.#showStatus(`${user.name} added. Acting as ${user.name}.`);
            }, true);
          }}>
              <fieldset ?disabled=${this.#busy} style="border: 0; margin: 0; padding: 0">
                <label>Name<input name="name" maxlength="80" required autofocus></label>
                <label>Role<select name="role" required>
                  ${roles.map(role => html`<option value=${role}>${role}</option>`)}
                  </select></label>
                <label>Tenant<select name="tenantId" required ?disabled=${!this.#tenants.length}>
                  ${this.#tenants.map(tenant => html`<option value=${tenant}>${tenant}</option>`)}
                  </select></label>
                ${this.#tenants.length ? nothing : html`<p class="meta">No tenants are available in this scenario.</p>`}
                ${dialogActions(view, 'Add user', false, !this.#tenants.length)}
              </fieldset>
            </form>`,
        };
      case 'view':
        return model && this.#current ? this.#renderRecordDetails(model, dialog.row, view) : undefined;
      case 'delete':
        return model ? {
          title: `Delete this ${model.name}?`, confirm: true,
          body: confirmation(view, 'Delete this record from the use case.', 'Delete record', () => void this.#mutate('DELETE', model, dialog.row)),
        } : undefined;
      case 'record': {
        if (!model || !this.#current) return;
        const ability = abilityFor(this.#current.policy, this.identity, this.#users, this.#current.relationshipApproach);
        const editableModel = this.#current.relationshipApproach && model.name === 'Project'
          ? { ...model, fields: model.fields.filter(field => field.name !== 'projectAdminIds') } : model;
        const form = {
          model: editableModel, row: dialog.row, models: this.#current.models, choices: this.#choices, options: this.#relationOptions,
          change: (key: string, value: string) => {
            this.#choices = { ...this.#choices, [key]: value };
            this.requestUpdate();
          },
          canCreate: (model: Model) => model.operations.includes('create') && can(ability, 'create', model),
        };
        return {
          title: `${dialog.row ? 'Edit' : 'Create'} ${model.name}`, wide: true,
          body: html`<form @submit=${(event: SubmitEvent) => {
            event.preventDefault();
            try {
              const values = recordValues(form, new FormData(event.currentTarget as HTMLFormElement));
              void this.#mutate(dialog.row ? 'PATCH' : 'POST', model, dialog.row, values);
            } catch (error) {
              this.#dialogError = error instanceof Error ? error.message : String(error);
              this.requestUpdate();
            }
          }}>
              <fieldset ?disabled=${this.#busy} style="border: 0; margin: 0; padding: 0">
                ${recordForm(form)}
                ${dialogActions(view, dialog.row ? 'Save changes' : 'Create record')}
              </fieldset>
            </form>`,
        };
      }
      case 'composer': return this.#inspector.composerDialog(dialog, this.#users, view, this.#dialogError);
    }
  }

  render() {
    const current = this.#current;
    const dialogView = { busy: this.#busy, ready: this.#ready, dismiss: (event?: Event) => this.#dismiss(event) };
    return html`<div class="shell">
        ${header(this.#runtime, this.theme, theme => { this.theme = theme; })}
        <main class="main">
          <div class="intro"><div>
              <h1>Define once. Enforce everywhere</h1>
              <p>From UI changes to API traces, with custom entities' schema and Ability definitions.</p>
            </div></div>
          ${this.#runtimeError ? html`<div
              class="error group result"
              role="alert"
            >${this.#runtimeError}<button @click=${() => this.#start()}>Retry</button></div>` : nothing}
          ${this.#renderWorkspace(current, dialogView)}
        </main>
      </div>`;
  }

  #renderWorkspace(current: UseCase | undefined, dialogView: DialogActions) {
    return html`
      <section class="panel case-toolbar" aria-label="Use cases">
        <div class="body">
          <div class="group">
            <label>Saved use case <select
                ?disabled=${this.#busy || !this.#ready}
                @change=${(event: Event) => {
                  const id = (event.target as HTMLSelectElement).value;
                  if (id) void this.#work(() => this.#openCase(id));
                }}
              >
                <option value="" ?selected=${!current} disabled>Choose a use case</option>
                ${this.#cases.map(item => html`<option
                    value=${item.id}
                    ?selected=${item.id === current?.id}
                  >${item.name}</option>`)}
              </select></label>
            <button
              ?disabled=${this.#busy || !this.#ready}
              @click=${() => this.#newCase()}
            >New use case</button>
          </div>
          <div class="group">
            <input
              id="import-case"
              type="file"
              accept=".sqlite,.sqlite3,.db,application/vnd.sqlite3"
              hidden
              @change=${(event: Event) => {
              const input = event.target as HTMLInputElement;
              const file = input.files?.[0];
              input.value = '';
              void this.#import(file);
            }}
            >
            <button
              ?disabled=${this.#busy || !this.#ready}
              @click=${() => this.renderRoot.querySelector<HTMLInputElement>('#import-case')?.click()}
            >Import SQLite</button>
            <button
              ?disabled=${!current || this.#busy || !this.#ready}
              @click=${() => this.#export()}
            >Export SQLite</button>
          </div>
        </div>
      </section>
      ${!this.#ready || !this.#initialized ? html`<p
          class="empty"
          role="status"
        >Opening the browser database…</p>` : nothing}
      ${this.#error ? html`<p class="error case-error" role="alert">${this.#error}</p>` : nothing}
      <div class="case-status" role="status" aria-atomic="true">${this.#status
        ? html`<p>${this.#status}</p>` : nothing}</div>
      <div class="layout case-layout">
        <section class="panel case-main" aria-label="Application">
          <header class="panel-head"><h2>${current?.config.name ?? 'Application'}</h2>
            ${current ? html`<small>${ormNames[current.config.orm]}</small>` : nothing}</header>
          <div class="body">${this.#renderApplication()}</div>
        </section>
        <aside class="case-tools" aria-label="Use case tools">
          <nav class="tabs" aria-label="Use case tools">
            ${workspaceTabs.map(tab => html`<button
                aria-pressed=${this.#tab === tab}
                @click=${() => { this.#tab = tab; this.#error = ''; this.requestUpdate(); }}
              >${tab}</button>`)}
          </nav>
          ${keyed(this.#tab, html`
            <section class="panel case-settings" aria-label=${this.#tab}>
              <div class="body">${this.#tab === 'Schema & seeds' ? this.#renderSchema() : this.#renderPolicy()}</div>
            </section>`)}
        </aside>
        ${this.#inspector.render(true)}
      </div>
      ${modal(this.#dialog?.kind, this.#renderDialog(dialogView), this.#dialogError, dialogView)}`;
  }
}

if (!customElements.get('casl-playground')) customElements.define('casl-playground', CaslPlayground);

declare global {
  interface HTMLElementTagNameMap {
    'casl-playground': CaslPlayground;
  }
}
