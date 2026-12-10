import { html } from 'lit';
import { icon } from './shared/icon';
import caslLogo from './casl-logo.png';

export type Theme = 'auto' | 'light' | 'dark';
export type RuntimeState = 'starting' | 'ready' | 'error';

const SERVICE_WORKER_STATES = {
  starting: 'Starting browser runtime',
  ready: 'Service Worker active',
  error: 'Runtime unavailable',
};
const THEMES = ['auto', 'light', 'dark'];

export function header(runtime: RuntimeState, theme: Theme, selectTheme: (theme: Theme) => void) {
  return html`
    <header class="topbar">
      <div class="top-inner">
        <div class="brand-group">
          <div class="brand">
            <img
              class="mark"
              src=${caslLogo}
              alt=""
              width="35"
              height="35"
            >
            <strong>CASL Playground</strong>
            <span class="runtime" role="status" data-state=${runtime} title="${SERVICE_WORKER_STATES[runtime]}"></span>
          </div>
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
