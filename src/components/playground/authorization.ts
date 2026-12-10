import type { AnyAbility } from '@casl/ability';
import { LitElement, html, css, nothing } from 'lit';
import { guard } from 'lit/directives/guard.js';
import type { Project, ScenarioId, Workspace } from '../../app/domain';
import type { Scenario } from '../../scenarios';
import { highlighted } from '../shared/code';
import { docsLink } from '../shared/docs-link';
import { json } from '../shared/json';
import './scenario-picker';

export interface AuthorizationView {
  active: boolean;
  ready: boolean;
  ability: AnyAbility;
  scenario: Scenario;
  record?: Project | Workspace;
  source: string;
  edited: boolean;
  status: string;
  edit: (source: string) => void;
  restore: () => void;
  inspect: (detail: 'rules' | 'attributes') => void;
  selectScenario: (id: ScenarioId) => void;
}

export class Authorization extends LitElement {
  static properties = { view: { attribute: false } };

  view!: AuthorizationView;

  protected createRenderRoot() { return this; }

  render() {
    const view = this.view;
    if (!view) return nothing;
    const { record } = view;
    return html`
      <section
        class="panel authorize"
        data-active=${view.active}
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
          <casl-scenario-picker
            .scenario=${view.scenario}
            .selectScenario=${view.selectScenario}
          ></casl-scenario-picker>
          <div class="tab-enter">
            ${permissionSource(view)}
            <details class="code-details" @toggle=${(event: Event) => {
            if ((event.currentTarget as HTMLDetailsElement).open) view.inspect('rules');
          }}>
              <summary>Resolved CASL rules</summary>
            <pre>${highlighted(json(view.ability.rules), 'json')}</pre>
            </details>
            <details class="code-details" @toggle=${(event: Event) => {
            if ((event.currentTarget as HTMLDetailsElement).open) view.inspect('attributes');
          }}>
              <summary>Resource attributes${record ? ` · ${record.name}` : ''}</summary>
            <pre>${record ? highlighted(json(record), 'json') : 'Select a resource in the application.'}</pre>
            </details>
          </div>
        </div>
      </section>`;
  }
}

export const authorizationStyle = css`
  casl-authorization, casl-scenario-picker { display: block; min-width: 0 }
  .authorize .body { padding-bottom: .9rem; resize: vertical; overflow: auto; min-height: 13rem; height: 25rem; max-height: 52rem }
  .authorization-summary { padding: .63rem; background: var(--raised); border: 1px solid var(--border); border-radius: 7px; margin-bottom: .65rem }
  .authorization-summary .meta { margin-top: .35rem; overflow-wrap: anywhere }
  .code-heading { justify-content: space-between; margin-bottom: .5rem }
  .policy-feedback { margin-top: .5rem }
  .policy-feedback { overflow-wrap: anywhere }
  .code-details { margin-top: .65rem }
  summary { cursor: pointer; font-size: .88rem; font-weight: 600 }

  @container playground (max-width: 760px) {
    .authorize .body { resize: none; height: auto; max-height: none }
  }
`;

if (!customElements.get('casl-authorization')) customElements.define('casl-authorization', Authorization);

function permissionSource(view: AuthorizationView) {
  const code = view.source;
  return html`
    <div class="code-heading group"><h3>Permission definition</h3>
      <div class="group">
        ${view.edited
          ? html`
            <button
              aria-haspopup="dialog"
              ?disabled=${!view.ready}
              @click=${view.restore}
            >Restore default</button>`
          : nothing}
        <button
          aria-haspopup="dialog"
          ?disabled=${!view.ready}
          @click=${() => view.edit(code)}
        >Edit ability</button>
      </div>
    </div>
    <pre><code>${guard([code], () => highlighted(code, 'typescript'))}</code></pre>
    ${view.status ? html`<p
        class="policy-feedback meta"
        role="status"
      >${view.status}</p>` : nothing}
  `;
}
