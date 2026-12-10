import { html, nothing } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import type { RelationshipMode, ScenarioId } from '../../app/domain';
import { scenarios } from '../../scenarios';
import { scenarioDocsLink } from '../shared/docs-link';
import { icon } from '../shared/icon';
import caslLogo from './casl-logo.png';

export type Theme = 'auto' | 'light' | 'dark';
export type RuntimeState = 'starting' | 'ready' | 'error';
export type ResetOperation = 'reset' | 'reset-all';

const SERVICE_WORKER_STATUS = {
  starting: 'Starting browser runtime',
  ready: 'Service Worker active',
  error: 'Runtime unavailable',
};

const THEMES = ['auto', 'light', 'dark'] as const;

export function header(runtime: RuntimeState, theme: Theme, selectTheme: (theme: Theme) => void) {
  return html`
    <header class="topbar">
      <div class="top-inner">
        <div class="brand-group">
          <div class="brand"><img
              class="mark"
              src=${caslLogo}
              alt=""
              width="35"
              height="35"
            ><strong>CASL Playground</strong>
          </div>
          <span class="runtime" role="status" data-state="${runtime}" title="${SERVICE_WORKER_STATUS[runtime]}"></span>
        </div>
        <div class="group top-actions">
          <a
            class="examples-link"
            href="https://github.com/stalniy/casl-examples"
            target="_blank"
            rel="noopener noreferrer"
          >More examples</a>
          <a
            class="header-link feedback-link"
            href="https://github.com/stalniy/casl/discussions/new?category=playground"
            target="_blank"
            rel="noopener noreferrer"
            title="Questions &amp; feedback"
            aria-label="Questions &amp; feedback (opens GitHub in a new tab)"
          >${icon('feedback')}</a>
          <a
            class="header-link"
            href="https://github.com/stalniy/casl-playground/"
            target="_blank"
            rel="noopener noreferrer"
          >About</a>
          <select
            aria-label="Theme"
            @change=${(event: Event) => { selectTheme((event.target as HTMLSelectElement).value as Theme); }}
          >
            ${THEMES.map(item => html`
              <option value=${item} ?selected=${theme === item}>
                ${item === 'auto' ? 'System' : item[0].toUpperCase() + item.slice(1)}
              </option>
            `)}
          </select>
        </div>
      </div>
    </header>
  `;
}

export function scenarioPicker(
  scenario: typeof scenarios[number],
  relationships: RelationshipMode,
  selectScenario: (id: ScenarioId) => void,
  selectRelationships: (mode: RelationshipMode) => void,
) {
  return html`<section class="scenario" aria-label="Authorization scenarios">
      <div class="tabs" aria-label="Scenarios">
        ${scenarios.map(item => html`<button
            aria-pressed=${scenario.id === item.id}
            @click=${() => selectScenario(item.id)}
          >${item.label}</button>`)}
      </div>
      <div class="scenario-info">
  ${keyed(scenario.id, html`<p class="tab-enter">${scenario.description}
      ${scenarioDocsLink(scenario.id, relationships)}</p>`)}
  ${scenario.relationships ? html`<label>Relationship approach
      <select aria-label="Relationship approach" @change=${(event: Event) => {
      selectRelationships((event.target as HTMLSelectElement).value as RelationshipMode);
    }}>
        <option
          value="denormalized"
          ?selected=${relationships !== 'sql'}
        >Denormalized</option>
        <option
          value="sql"
          ?selected=${relationships === 'sql'}
        >SQL relations</option>
      </select>
    </label>` : nothing}
      </div>
    </section>`;
}

export function tools(ready: boolean, reset: (operation: ResetOperation) => void, download: () => void) {
  return html`<footer class="tools">
      <small>Browser-local simulation · SQLite WASM · IndexedDB</small>
      <div class="group">
        <button
          aria-haspopup="dialog"
          ?disabled=${!ready}
          @click=${() => reset('reset')}
        >Reset scenario</button>
        <button
          aria-haspopup="dialog"
          ?disabled=${!ready}
          @click=${() => reset('reset-all')}
        >Reset session</button>
        <button
          ?disabled=${!ready}
          @click=${download}
        >Download SQLite</button>
      </div>
    </footer>`;
}
