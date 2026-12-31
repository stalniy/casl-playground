import { LitElement, html, css, nothing } from "lit";
import type { EntitySchema, ScenarioId } from "../../app/domain.ts";
import { sharedStyles } from "../shared/styles.ts";
import type { AuthorizationEditorView } from "./authorization.ts";
import type { TypeScriptValidation } from "./monaco-setup.ts";
import "./ability-editor.ts";

const validationFeedback = {
  pending: "Checking TypeScript…",
  invalid: "Fix the TypeScript issues in the ability source before saving.",
  unavailable: "TypeScript validation is unavailable. The ability cannot be saved.",
  valid: "",
};

export class PermissionSource extends LitElement {
  static properties = { view: { attribute: false }, editorDeferred: { type: Boolean } };
  static styles = [sharedStyles, css`
    :host {
      display: block
    }
    .code-heading {
      justify-content: space-between;
      margin-bottom: .5rem
    }
    .code-heading .group {
      justify-content: flex-end
    }
    .policy-feedback {
      margin-top: .5rem;
      overflow-wrap: anywhere
    }
  `];

  view?: AuthorizationEditorView;
  editorDeferred = false;

  validationFor(source: string, schema: EntitySchema, scenario: ScenarioId): TypeScriptValidation {
    const editor = this.renderRoot.querySelector("casl-ability-editor");
    return editor?.validationFor(source, schema, scenario) ?? "pending";
  }

  #validationChanged() {
    this.requestUpdate();
  }

  render() {
    const view = this.view;
    if (!view) return nothing;
    const validation = this.validationFor(view.draft, view, view.scenario.id);
    const dirty = view.draft !== view.source;
    const updateDraft = (event: CustomEvent<string>) => view.updateDraft(event.detail);
    return html`
      <div class="code-heading group">
        <div class="group">
          ${dirty
            ? html`
              <button
                class="btn"
                ?disabled=${view.saving}
                @click=${view.discard}
              >Discard changes</button>
              <button
                class="btn primary"
                ?disabled=${!view.ready || view.saving || validation !== "valid"}
                @click=${view.save}
              >Save &amp; apply</button>`
            : nothing}
          ${!view.isDefault
            ? html`
              <button
                class="btn"
                aria-haspopup="dialog"
                ?disabled=${!view.ready || view.saving}
                @click=${view.restore}
              >Restore default</button>`
            : nothing}
        </div>
      </div>
      <casl-ability-editor .value=${view.draft} .applied=${view.source} .theme=${view.theme}
        .deferred=${this.editorDeferred}
        .entities=${view.entities} .rootEntityTypes=${view.rootEntityTypes} .scenario=${view.scenario.id}
        @ability-input=${updateDraft}
        @validation-change=${this.#validationChanged}></casl-ability-editor>
      ${dirty && validationFeedback[validation]
        ? html`<p class="policy-feedback meta" role="status">${validationFeedback[validation]}</p>`
        : nothing}
      ${view.error
        ? html`
          <p
            class="policy-feedback error"
            role="alert"
          >${view.error}</p>`
        : nothing}
      ${view.saving
        ? html`
          <p
            class="policy-feedback meta"
            role="status"
          >Saving ability…</p>`
        : nothing}
      ${view.status
        ? html`
          <p
            class="policy-feedback meta"
            role="status"
          >${view.status}</p>`
        : nothing}
    `;
  }
}

customElements.define("casl-permission-source", PermissionSource);

declare global {
  interface HTMLElementTagNameMap {
    "casl-permission-source": PermissionSource;
  }
}
