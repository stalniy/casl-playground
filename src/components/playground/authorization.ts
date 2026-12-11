import type { AnyAbility } from "@casl/ability";
import { LitElement, html, css, nothing } from "lit";
import type { ScenarioId } from "../../app/domain";
import type { Scenario } from "../../scenarios";
import { highlighted } from "../shared/code";
import { docsLink } from "../shared/docs-link";
import { sharedStyles, panelStyles } from "../shared/styles";
import { json } from "../shared/json";
import type { Theme } from "./chrome";
import "./ability-editor";
import "./scenario-picker";

export interface AuthorizationView {
  active: boolean;
  ready: boolean;
  ability: AnyAbility;
  scenario: Scenario;
  record?: Record<string, unknown>;
  source: string;
  draft: string;
  theme: Theme;
  edited: boolean;
  status: string;
  error: string;
  saving: boolean;
  updateDraft: (source: string) => void;
  save: () => void;
  discard: () => void;
  restore: () => void;
  inspect: (detail: "rules" | "attributes") => void;
  selectScenario: (id: ScenarioId) => boolean;
}

export class Authorization extends LitElement {
  static properties = { view: { attribute: false } };

  view!: AuthorizationView;

  static styles = [
    sharedStyles,
    panelStyles,
    css`
      :host { display: block; min-width: 0 }
      .authorize[data-active=false] { display: none }
      .authorization-docs { justify-content: flex-end; margin-bottom: .65rem }
      .docs-link { color: var(--accent); font-size: .875rem; text-underline-offset: .18em }
      .docs-link:hover { color: var(--text) }
      .authorize .body { padding-bottom: .9rem; min-height: 13rem; }
      .authorization-summary { padding: .63rem; background: var(--raised); border: 1px solid var(--border); border-radius: 7px; margin-bottom: .65rem }
      .authorization-summary .meta { margin-top: .35rem; overflow-wrap: anywhere }
      .code-heading { justify-content: space-between; margin-bottom: .5rem }
      .code-heading .group { justify-content: flex-end }
      .policy-feedback { margin-top: .5rem }
      .policy-feedback { overflow-wrap: anywhere }
      .code-details { margin-top: .65rem }
      summary { cursor: pointer; font-size: .88rem; font-weight: 600 }
    `
  ];

  render() {
    const view = this.view;
    if (!view) return nothing;
    const { record } = view;
    return html`
      <section
        class="authorize"
        data-active=${view.active}
        aria-label="Authorization"
      >
        <div class="body">
          <casl-scenario-picker
            .scenario=${view.scenario}
            .selectScenario=${view.selectScenario}
          ></casl-scenario-picker>
          <div class="tab-enter">
            ${permissionSource(view)}
            <details class="code-details" @toggle=${(event: Event) => {
              if ((event.currentTarget as HTMLDetailsElement).open) view.inspect("rules");
            }}>
              <summary>
                <span>Resolved CASL rules</span>
                <span style="float: right">
                  ${docsLink("guide/define-rules/#ability-builder-class", "Define ability rules")}
                </span>
              </summary>
              <pre>${highlighted(json(view.ability.rules), "json")}</pre>
            </details>
            <div class="group authorization-docs"></div>
          </div>
        </div>
      </section>`;
  }
}

if (!customElements.get("casl-authorization")) customElements.define("casl-authorization", Authorization);

function permissionSource(view: AuthorizationView) {
  const dirty = view.draft !== view.source;
  return html`
    <div class="code-heading group">
      <div class="group">
        ${dirty
          ? html`<button
              ?disabled=${view.saving}
              @click=${view.discard}
            >Discard changes</button>
            <button
              class="primary"
              ?disabled=${!view.ready || view.saving}
              @click=${view.save}
            >Save &amp; apply</button>`
          : nothing}
        ${view.edited
          ? html`
            <button
              aria-haspopup="dialog"
              ?disabled=${!view.ready || view.saving}
              @click=${view.restore}
            >Restore default</button>`
          : nothing}
      </div>
    </div>
    <casl-ability-editor .value=${view.draft} .applied=${view.source} .theme=${view.theme}
      @ability-input=${(event: CustomEvent<string>) => view.updateDraft(event.detail)}></casl-ability-editor>
    ${view.error ? html`<p class="policy-feedback error" role="alert">${view.error}</p>` : nothing}
    ${view.saving
      ? html`<p
          class="policy-feedback meta"
          role="status"
        >Saving ability…</p>`
      : nothing}
    ${view.status
      ? html`<p
          class="policy-feedback meta"
          role="status"
        >${view.status}</p>`
      : nothing}
  `;
}
