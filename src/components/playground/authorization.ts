import type { AnyAbility } from '@casl/ability';
import { html, nothing } from 'lit';
import { guard } from 'lit/directives/guard.js';
import type { Project, Workspace } from '../../app/domain';
import { highlighted } from '../shared/code';
import { docsLink } from '../shared/docs-link';
import { json } from '../shared/json';

interface AuthorizationView {
  active: boolean;
  ready: boolean;
  ability: AnyAbility;
  record?: Project | Workspace;
  source: string;
  edited: boolean;
  status: string;
  edit: (source: string) => void;
  restore: () => void;
  inspect: (detail: 'rules' | 'attributes') => void;
}

export function authorization(view: AuthorizationView) {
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
