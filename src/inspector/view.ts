import { html, nothing } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { highlighted } from '../components/code';
import { docsLink } from '../components/docs-link';
import type { RequestDraft, Selection } from '../app/client';
import type { Identity } from '../app/domain';
import { formatInspectorSql } from './sql';
import type { ExecutionStep, HttpTrace } from './types';

export const json = (value: unknown) => JSON.stringify(value, null, 2);

function payload(value: string | null) {
  if (value === null || value === '') return '—';
  try { return highlighted(json(JSON.parse(value)), 'json'); } catch { return value; }
}

function headersAndBody(trace: HttpTrace) {
  return html`
    <div class="detail-part"><h3>Request</h3><pre>${highlighted(json(trace.request.headers), 'json')}</pre><pre>${payload(trace.request.body)}</pre></div>
    <div class="detail-part"><h3>Response</h3><pre>${highlighted(json(trace.response.headers), 'json')}</pre><pre>${payload(trace.response.body)}</pre></div>`;
}

function bindings(params: unknown[]) {
  return params.length ? html`<p class="trace-bindings"><strong>Bindings</strong>
      <code>${highlighted(JSON.stringify(params), 'json')}</code></p>` : nothing;
}

function statusPill(status: number) {
  return html`<span class="pill ${status < 400 ? 'good' : 'bad'}">HTTP ${status}</span>`;
}

function traceStep(step: ExecutionStep, trace: HttpTrace) {
  switch (step.kind) {
    case 'sql': {
      const statement = step.statement;
      const title = statement.sql.match(/^\s*([A-Z]+)/i)?.[1]?.toUpperCase() ?? 'SQL';
      const count = statement.rows ?? statement.affected;
      const result = statement.rows !== undefined ? 'returned' : 'affected';
      return html`
        <div class="trace-step-head"><h3>SQLite · ${title}</h3>
          ${count === undefined ? nothing : html`<span class="pill">${count} ${result}</span>`}
        </div>
        <pre><code>${highlighted(formatInspectorSql(statement.sql), 'sql')}</code></pre>
        ${bindings(statement.params)}
        ${statement.error ? html`<p class="error trace-note">${statement.error}</p>` : nothing}
        ${statement.sample?.length ? html`<details class="trace-details">
            <summary>${statement.rows === statement.sample.length ? 'Returned rows' : `First ${statement.sample.length} returned rows`}</summary>
          <pre>${highlighted(json(statement.sample), 'json')}</pre>
          </details>` : nothing}`;
    }
    case 'identity':
      return html`
        <div class="trace-step-head"><h3>User identity</h3>
          <span class="pill ${step.user ? 'good' : 'bad'}">${step.user?.id ?? step.requested}</span>
        </div>
        <p class="trace-note meta">${step.user ? `${step.user.name} · ${step.user.role} · ${step.user.tenantId}` : 'No user matched the supplied identity.'}</p>`;
    case 'check': {
      const { decision } = step;
      const { call } = decision;
      const subject = call.attributes ? `subject(${JSON.stringify(call.type)}, resource)` : JSON.stringify(call.type);
      const source = `ability.can(${JSON.stringify(call.action)}, ${subject}) // ${decision.allowed}`;
      const title = decision.stage === 'type' ? 'CASL · Type check' : `CASL · ${decision.resourceState ?? 'Record check'}`;
      return html`
        <div class="trace-step-head"><h3>${title}</h3>
          <span class="pill ${decision.allowed ? 'good' : 'bad'}">${decision.allowed ? 'Allowed' : 'Denied'}</span>
        </div>
        <pre><code>${highlighted(source, 'typescript')}</code></pre>
        ${decision.stage === 'type' && decision.allowed
          ? html`<p class="trace-note meta">CASL found a possible grant. The SQL predicate applies the record conditions.</p>` : nothing}
        ${call.attributes ? html`<details class="trace-details">
            <summary>Resource passed to CASL · ${decision.resourceId}</summary>
          <pre>${highlighted(json(call.attributes), 'json')}</pre>
          </details>` : nothing}
        ${decision.relevantRules.length ? html`<details class="trace-details">
            <summary>${decision.matchingRule && decision.stage === 'object' ? 'Matching rule and rule order' : 'Relevant rules'}</summary>
          <pre>${highlighted(json({ [decision.stage === 'object' ? 'matchingRule' : 'ruleForTypeCheck']: decision.matchingRule,
            rulesInPriorityOrder: decision.relevantRules }), 'json')}</pre>
          </details>` : nothing}`;
    }
    case 'predicate': {
      const { filter } = step;
      return html`
        <div class="trace-step-head"><h3>Authorization predicate</h3><span class="pill">UCAST</span>
          ${docsLink('advanced/ability-to-database-query/', 'Filter records with CASL')}
        </div>
        <pre><code>${highlighted(`accessibleBy(ability, '${filter.action}').ofType('${filter.subject}')`, 'typescript')}</code></pre>
        <pre><code>${highlighted(formatInspectorSql(filter.predicate), 'sql')}</code></pre>
        ${bindings(filter.params)}`;
    }
    case 'response':
      return html`
        <div class="trace-step-head"><h3>Response</h3>${statusPill(step.status)}</div>
        ${trace.response.body ? html`<details class="trace-details" ?open=${step.status >= 400}>
            <summary>Response body</summary><pre>${payload(trace.response.body)}</pre>
          </details>` : nothing}`;
  }
}

function executionTimeline(trace: HttpTrace) {
  return html`<ol class="execution-trace" aria-label="Request execution trace">
    ${trace.steps.map(step => html`<li data-step=${step.kind}>${traceStep(step, trace)}</li>`)}
    </ol>`;
}

interface InspectorView {
  active: boolean;
  ready: boolean;
  traces: HttpTrace[];
  selected?: HttpTrace;
  apiBase: string;
  detail: string;
  message: string;
  clear: () => void;
  openComposer: () => void;
  replay: (trace: HttpTrace) => void;
  select: (trace: HttpTrace) => void;
  selectDetail: (detail: string) => void;
}

export function inspector(view: InspectorView) {
  const { selected } = view;
  return html`<section
      class="panel network"
      data-active=${view.active}
      aria-labelledby="inspector-heading"
    >
      <div class="panel-head">
        <h2 id="inspector-heading"><span aria-hidden="true">≋</span> Request inspector</h2>
        <div class="group">
          ${docsLink('advanced/debugging-testing/#debugging', 'Debug authorization')}
          <button @click=${view.clear} ?disabled=${!view.traces.length}>Clear</button>
          <button
            class="primary"
            aria-haspopup="dialog"
            ?disabled=${!view.ready}
            @click=${view.openComposer}
          >Compose request</button>
        </div>
      </div>
    ${view.message ? html`<div class="body" role="status">${view.message}</div>` : nothing}
      <div class="request-grid">
        <div class="request-list" aria-label="Captured requests">
          ${view.traces.length ? view.traces.map(trace => {
          const url = new URL(trace.url);
          const endpoint = url.pathname.slice(view.apiBase.length) + url.search;
          return html`<button class="request-row" aria-pressed=${trace.id === selected?.id}
              title=${trace.url} @click=${() => view.select(trace)}>
              <span>${trace.method}</span><span>${endpoint}</span>
              <span class=${trace.status < 400 ? 'ok' : 'failed'}>${trace.status}</span><time>${trace.duration.toFixed(1)} ms</time>
            </button>`;
        }) : html`<p class="empty">Requests appear here as the application uses the API.</p>`}
        </div>
        <div class="request-detail">
          ${selected ? html`
            <div class="panel-head">
              <h3 class="mono">${selected.method} ${new URL(selected.url).pathname}</h3>
              <button
                title="Edit and resend this request"
                aria-haspopup="dialog"
                ?disabled=${!view.ready}
                @click=${() => view.replay(selected)}
              >Replay</button>
            </div>
            <div class="tabs" aria-label="Request details">
              ${['Trace', 'Headers & body'].map(item => html`<button
                  aria-pressed=${view.detail === item}
                  @click=${() => view.selectDetail(item)}
                >${item}</button>`)}
            </div>
            <div class="body request-content">
              <div class="group result">
                ${statusPill(selected.status)}
                <span class="pill">${selected.scenario} · ${selected.identity}</span>
                <span class="pill" title=${selected.id}>${selected.id.slice(0, 8)}</span>
              </div>
            ${keyed(view.detail, html`<div class="tab-enter">${view.detail === 'Trace' ? executionTimeline(selected) : headersAndBody(selected)}</div>`)}
            </div>` : html`<p class="empty">Select a request to inspect its execution.</p>`}
        </div>
      </div>
    </section>`;
}

interface ComposerView {
  apiBase: string;
  draft: RequestDraft;
  replay?: Selection;
  identity: string;
  users?: Identity[];
  usersFailed: boolean;
  ready: boolean;
  send: (event: SubmitEvent) => void;
  cancel: () => void;
  updateDraft: (draft: RequestDraft) => void;
}

export function requestComposer(view: ComposerView) {
  const { draft, replay, identity, users } = view;
  const methods = ['GET', 'POST', 'PATCH', 'DELETE', 'PUT', 'HEAD', 'OPTIONS'];
  if (!methods.includes(draft.method)) methods.push(draft.method);
  return html`<form class="composer" @submit=${view.send}>
      <div class="group">
        <label>Send as
          <select name="identity" ?disabled=${!users} required>
            ${users ? html`
              ${users.some(user => user.id === identity) ? nothing : html`<option
                  value=${identity}
                  selected
                >${identity}</option>`}
              ${users.map(user => html`<option
                  value=${user.id}
                  ?selected=${user.id === identity}
                >${user.name} (${user.role})</option>`)}`
              : html`<option>${view.usersFailed ? 'Users unavailable' : 'Loading users…'}</option>`}
          </select>
        </label>
        <label>Method
          <select
            name="method"
            .value=${draft.method}
            @change=${(event: Event) => view.updateDraft({ ...draft, method: (event.target as HTMLSelectElement).value })}
          >
            ${methods.map(method =>
              html`<option
                  value=${method}
                  ?selected=${method === draft.method}
                >${method}</option>`)}
          </select>
        </label>
        <label class="path">Path within ${view.apiBase}
          <input
            name="path"
            required
            autofocus
            .value=${draft.path}
            @input=${(event: Event) => view.updateDraft({ ...draft, path: (event.target as HTMLInputElement).value })}
          >
        </label>
      </div>
      <div class="payload">
        <label>JSON body<textarea
name="body"
?disabled=${draft.method === 'GET' || draft.method === 'HEAD'}
.value=${draft.body ?? ''}
@input=${(event: Event) => view.updateDraft({ ...draft, body: (event.target as HTMLTextAreaElement).value })}
></textarea></label>
        <label>Request headers (JSON object)<textarea
name="headers"
placeholder='{"accept":"application/json"}'
.value=${draft.headers ? json(draft.headers) : ''}
></textarea></label>
      </div>
      ${replay ? html`<small>Uses the captured scenario (${replay.scenario}) and relationship mode (${replay.relationships}).</small>` : nothing}
      <div class="dialog-actions">
        <button type="button" @click=${view.cancel}>Cancel</button>
        <button class="primary" ?disabled=${!view.ready || !users}>Send request</button>
      </div>
    </form>`;
}
