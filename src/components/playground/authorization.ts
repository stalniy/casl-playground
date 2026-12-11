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

  static styles = [sharedStyles, panelStyles, css`
  :host { display: block; min-width: 0 }
  .panel[data-active=false] { display: none }
  .docs-link { color: var(--accent); font-size: .875rem; text-underline-offset: .18em }
  .docs-link:hover { color: var(--text) }
  .authorize .body { padding-bottom: .9rem; resize: vertical; overflow: auto; min-height: 13rem; height: 25rem; max-height: 52rem }
  .authorization-summary { padding: .63rem; background: var(--raised); border: 1px solid var(--border); border-radius: 7px; margin-bottom: .65rem }
  .authorization-summary .meta { margin-top: .35rem; overflow-wrap: anywhere }
  .code-heading { justify-content: space-between; margin-bottom: .5rem }
  .code-heading .group { justify-content: flex-end }
  .policy-feedback { margin-top: .5rem }
  .policy-feedback { overflow-wrap: anywhere }
  .code-details { margin-top: .65rem }
  summary { cursor: pointer; font-size: .88rem; font-weight: 600 }

  @container playground (max-width: 760px) {
    .authorize .body { resize: none; height: auto; max-height: none }
  }
`];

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
            ${docsLink("guide/define-rules/#ability-builder-class", "Define ability rules")}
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
              if ((event.currentTarget as HTMLDetailsElement).open) view.inspect("rules");
            }}>
              <summary>Resolved CASL rules</summary>
            <pre>${highlighted(json(view.ability.rules), "json")}</pre>
            </details>
            <details class="code-details" @toggle=${(event: Event) => {
              if ((event.currentTarget as HTMLDetailsElement).open) view.inspect("attributes");
            }}>
              <summary>Resource attributes${record ? ` · ${String(record.name ?? "")}` : ""}</summary>
            <pre>${record ? highlighted(json(record), "json") : "Select a resource in the application."}</pre>
            </details>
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
