import { replayDraft, type RequestDraft, type Selection } from '../client';
import type { Identity } from '../../app/domain';
import type { HttpTrace } from '../../runtime/protocol';
import { findScenario } from '../../scenarios';
import type { DialogActions, DialogContent } from '../dialog';
import { requestComposer } from './request-composer';
import type { RequestDetail } from './request-detail';
import { inspector } from './request-inspector';

export type ComposerDialog = { kind: 'composer'; replay?: { draft: RequestDraft; selection: Selection; users?: Identity[] } };
export type ComposerOperation = 'compose' | 'replay';
export type InspectorObservation = 'clear' | 'select' | 'trace' | 'headers-body';

interface InspectorHost {
  apiBase: () => string;
  initialDraft?: () => RequestDraft;
  selection: () => Selection;
  ready: () => boolean;
  update: () => void;
  emit: (detail: Record<string, unknown>) => void;
  observe: (interaction: InspectorObservation) => void;
  transitionDetail: (change: () => void) => void;
  composer: () => ComposerDialog | undefined;
  openComposer: (dialog: ComposerDialog) => void;
  updateComposer: (dialog: ComposerDialog) => void;
  closeComposer: () => void;
  setError: (message: string) => void;
  invalid: (operation: ComposerOperation, selection: Selection) => void;
  listUsers: (selection: Selection) => Promise<Identity[]>;
  send: (draft: RequestDraft, operation: ComposerOperation, selection: Selection) => Promise<Response>;
  refresh: () => Promise<void>;
  download: (response: Response) => Promise<void>;
}

export class RequestInspector {
  #traces: HttpTrace[] = [];
  #selected?: string;
  #detail: RequestDetail = 'Trace';
  #draft: RequestDraft = { method: 'PATCH', path: '/projects/atlas', body: '{\n  "name": "Atlas API updated"\n}' };
  #message = '';
  #sendToken?: symbol;
  #ignored = new Set<string>();
  #handles = new Set<string>();

  constructor(private readonly host: InspectorHost) {}

  track(id: string) {
    this.#handles.add(id);
    if (this.#handles.size > 200) this.#handles.delete(this.#handles.values().next().value!);
  }

  capture(trace: HttpTrace) {
    const selection = this.host.selection();
    if (trace.session !== selection.session || this.#ignored.has(trace.id)) return;
    if ((selection.scenario === 'use-cases') !== new URL(trace.url).pathname.startsWith(`${this.host.apiBase()}/use-cases/`)) return;
    const url = new URL(trace.url);
    if (url.origin !== location.origin || !url.pathname.startsWith(`${this.host.apiBase()}/`)) return;
    this.#traces = [trace, ...this.#traces.filter(row => row.id !== trace.id)].slice(0, 100);
    this.host.update();
    return true;
  }

  clear() {
    this.#ignored = new Set([...this.#handles, ...this.#traces.map(row => row.id)]);
    this.#traces = [];
    this.#selected = undefined;
    this.#setMessage('');
  }

  select(id: string | undefined) {
    this.#selected = id;
    this.#detail = 'Trace';
    this.host.update();
  }

  cancelSend() {
    this.#sendToken = undefined;
  }

  selectionChanged() {
    this.cancelSend();
    this.#setMessage('');
  }

  #setMessage(message: string) {
    this.#message = message;
    this.host.update();
  }

  async #send(draft: RequestDraft, operation: ComposerOperation, selection: Selection) {
    const token = Symbol();
    this.#sendToken = token;
    this.host.emit({ interaction: operation });
    this.#message = 'Sending request…';
    this.select(undefined);
    try {
      const response = await this.host.send(draft, operation, selection);
      if (this.#sendToken === token) {
        this.select(response.headers.get('x-request-id') ?? undefined);
        this.#setMessage(`${draft.method} ${draft.path} · HTTP ${response.status}`);
      }
      const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(draft.method);
      if (mutation && response.ok && selection.scenario === this.host.selection().scenario && this.#sendToken === token) await this.host.refresh();
      if (response.ok && response.headers.get('content-type') === 'application/vnd.sqlite3') await this.host.download(response);
    } catch (error) {
      if (this.#sendToken === token) this.#setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  #compose(event: SubmitEvent) {
    event.preventDefault();
    const dialog = this.host.composer();
    if (!dialog || !this.host.ready()) return;
    const { replay } = dialog;
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const identity = data.get('identity');
    if (typeof identity !== 'string' || !identity) return;
    const selection = { ...(replay?.selection ?? this.host.selection()), identity };
    const operation = replay ? 'replay' : 'compose';
    try {
      const rawHeaders = String(data.get('headers') ?? '').trim();
      const headers = rawHeaders ? JSON.parse(rawHeaders) : {};
      if (!headers || typeof headers !== 'object' || Array.isArray(headers) || Object.values(headers).some(value => typeof value !== 'string')) {
        throw new Error('Headers must be a JSON object with string values.');
      }
      const draft = { ...(replay?.draft ?? this.#draft), headers };
      if (!replay) this.#draft = draft;
      this.host.closeComposer();
      void this.#send(draft, operation, selection);
    } catch (error) {
      this.host.setError(error instanceof Error ? error.message : String(error));
      this.host.invalid(operation, selection);
    }
  }

  async #replay(trace: HttpTrace) {
    let selection: Selection | undefined;
    try {
      const draft = replayDraft(this.host.apiBase(), trace);
      const generated = draft.path.startsWith('/use-cases/');
      const scenario = findScenario(trace.scenario);
      if (!generated && !scenario) throw new Error('This request has no replayable scenario.');
      selection = {
        session: this.host.selection().session, scenario: generated ? 'use-cases' : scenario!.id, identity: trace.identity,
        relationships: trace.request.headers['x-playground-relationships'] === 'sql' ? 'sql' : 'denormalized',
      };
      this.host.openComposer({
        kind: 'composer',
        replay: { draft, selection },
      });
      if (!scenario || scenario.id === this.host.selection().scenario) return;
      const users = await this.host.listUsers({
        ...selection, identity: scenario.seed.identities[0].id,
      });
      const dialog = this.host.composer();
      if (dialog?.replay?.selection === selection) {
        this.host.updateComposer({ ...dialog, replay: { ...dialog.replay, users } });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const dialog = this.host.composer();
      if (!selection) this.#setMessage(message);
      else if (dialog?.replay?.selection === selection) {
        this.host.setError(`Could not load users. Reopen Replay to try again. ${message}`);
      }
    }
  }

  composerDialog(dialog: ComposerDialog, currentUsers: Identity[], view: DialogActions, error: string): DialogContent {
    const { replay } = dialog;
    const users = replay && replay.selection.scenario !== this.host.selection().scenario ? replay.users : currentUsers;
    return {
      title: 'Compose request',
      wide: true,
      body: requestComposer({
        apiBase: this.host.apiBase(), ready: view.ready,
        draft: replay?.draft ?? this.#draft, replay: replay?.selection,
        identity: replay?.selection.identity ?? this.host.selection().identity, users,
        usersFailed: !users && !!error,
        cancel: () => view.dismiss(),
        send: event => this.#compose(event),
        updateDraft: draft => {
          if (dialog.replay?.selection.scenario === 'use-cases') return;
          if (dialog.replay) this.host.updateComposer({ ...dialog, replay: { ...dialog.replay, draft } });
          else {
            this.#draft = draft;
            this.host.update();
          }
        },
      }),
    };
  }

  render(active: boolean) {
    const { scenario, identity } = this.host.selection();
    const selected = this.#traces.find(trace => trace.id === this.#selected)
      ?? this.#traces.find(trace => trace.scenario === scenario && trace.identity === identity
        && trace.request.headers['x-playground-operation'] === 'list-projects')
      ?? this.#traces[0];
    return inspector({
      active, ready: this.host.ready(), traces: this.#traces, selected,
      detail: this.#detail, apiBase: this.host.apiBase(), message: this.#message,
      clear: () => {
        this.clear();
        this.host.emit({ interaction: 'clear' });
        this.host.observe('clear');
      },
      openComposer: () => {
        if (this.host.initialDraft) this.#draft = this.host.initialDraft();
        this.host.openComposer({ kind: 'composer' });
      },
      replay: trace => void this.#replay(trace),
      select: trace => {
        this.select(trace.id);
        this.host.emit({ interaction: 'select', requestId: trace.id });
        this.host.observe('select');
      },
      selectDetail: detail => {
        this.host.transitionDetail(() => {
          if (this.#detail === detail) return;
          this.#detail = detail;
          this.host.update();
          this.host.observe(detail === 'Trace' ? 'trace' : 'headers-body');
        });
        this.host.emit({ interaction: 'request-detail', detail });
      },
    });
  }
}
