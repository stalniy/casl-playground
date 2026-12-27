import type { AnyAbility } from "@casl/ability";
import { LitElement, css, html, nothing } from "lit";
import type { RequestDraft } from "../services/client";
import type { AbilityDefinition, EntitySchema, Scenario } from "../../app/domain";
import { highlighted } from "../shared/code";
import { docsLink, docsLinkStyles } from "../shared/docs-link";
import { json } from "../shared/json";
import { panelStyles, sharedStyles } from "../shared/styles";
import "./ability-editor";
import { AuthorizationDrafts } from "./authorization-drafts";
import type { Theme } from "./chrome";
import type { TypeScriptValidation } from "./monaco-setup";
import "./scenario-picker";

export interface AuthorizationEditorView extends EntitySchema {
  active: boolean;
  ready: boolean;
  ability: AnyAbility;
  scenario: Scenario;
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
  inspect: (detail: "rules") => void;
}

export interface AuthorizationView extends EntitySchema, Pick<
  AuthorizationEditorView,
"active" | "ready" | "ability" | "scenario" | "theme"
> {
  scope: string;
  blocked: boolean;
  editorDeferred?: boolean;
}

type AuthorizationRequest = { draft: RequestDraft; operation: string };
type AuthorizationApplied = { response: Response; restore: boolean };

export class AuthorizationRequestEvent extends CustomEvent<AuthorizationRequest> {
  response?: Promise<Response>;

  constructor(draft: RequestDraft, operation: string) {
    super("authorization-request", { detail: { draft, operation }, bubbles: true, composed: true });
  }
}

export class AuthorizationAppliedEvent extends CustomEvent<AuthorizationApplied> {
  completion?: Promise<void>;

  constructor(response: Response, restore: boolean) {
    super("authorization-applied", { detail: { response, restore }, bubbles: true, composed: true });
  }
}

export class Authorization extends LitElement {
  static properties = { view: { attribute: false } };

  view!: AuthorizationView;

  readonly #drafts = new AuthorizationDrafts({
    scope: () => this.view.scope,
    ready: () => this.view.ready && !this.view.blocked,
    canSave: source => this.#validationFor(source) === "valid",
    request: async (draft, operation) => {
      const event = new AuthorizationRequestEvent(draft, operation);
      this.dispatchEvent(event);
      if (!event.response) throw new Error("Authorization request was not handled.");
      return event.response;
    },
    applied: async (response, restore) => {
      const event = new AuthorizationAppliedEvent(response, restore);
      this.dispatchEvent(event);
      if (!event.completion) throw new Error("Authorization refresh was not handled.");
      await event.completion;
    },
    update: () => this.#changed(),
  });

  get source() { return this.#drafts.source; }

  get dirty() { return this.#drafts.dirty; }

  get busy() { return this.#drafts.busy; }

  get restoreState() { return this.#drafts.restoreState; }

  load(scope: string, policy: Pick<AbilityDefinition, "source" | "edited" | "rulesEvaluationError">) {
    this.#drafts.load(scope, policy);
    this.#changed();
  }

  invalidate() {
    this.#drafts.invalidate();
    this.#changed();
  }

  cancel() { this.#drafts.cancel(); }

  restore() { return this.#drafts.restore(); }

  disconnectedCallback() {
    this.cancel();
    super.disconnectedCallback();
  }

  #changed() {
    this.requestUpdate();
    this.dispatchEvent(new Event("authorization-state-change", { bubbles: true, composed: true }));
  }

  #notify(type: string, detail?: unknown) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  #validationFor(source: string): TypeScriptValidation {
    const editor = this.renderRoot.querySelector("casl-ability-editor");
    return editor?.validationFor(source, this.view, this.view.scenario.id) ?? "pending";
  }

  static styles = [
    sharedStyles,
    panelStyles,
    docsLinkStyles,
    css`
      :host {
        display: block;
        min-width: 0
      }
      .authorize[data-active=false] {
        display: none
      }
      .authorize .body {
        padding-bottom: .9rem;
        min-height: 13rem;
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
      .code-details {
        margin-top: .65rem
      }
      summary {
        cursor: pointer;
        font-size: .88rem;
        font-weight: 600
      }
    `,
  ];

  render() {
    if (!this.view) return nothing;
    const view = this.#drafts.view({
      ...this.view,
      restore: () => this.#notify("authorization-restore"),
      inspect: detail => this.#notify("authorization-inspect", detail),
    });
    return html`
      <section
        class="authorize"
        data-active=${view.active}
        aria-label="Authorization"
      >
        <div class="body">
          <casl-scenario-picker
            .scenario=${view.scenario}
          ></casl-scenario-picker>
          <div class="tab-enter" ?inert=${this.#drafts.source === null}>
            ${permissionSource(view, this.view.editorDeferred ?? false, this.#validationFor(view.draft), () => this.requestUpdate())}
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
          </div>
        </div>
      </section>`;
  }
}

if (!customElements.get("casl-authorization")) customElements.define("casl-authorization", Authorization);

const validationFeedback = {
  pending: "Checking TypeScript…",
  invalid: "Fix the TypeScript issues in the ability source before saving.",
  unavailable: "TypeScript validation is unavailable. The ability cannot be saved.",
  valid: "",
};

function permissionSource(
  view: AuthorizationEditorView,
  editorDeferred: boolean,
  validation: TypeScriptValidation,
  onValidationChange: () => void,
) {
  const dirty = view.draft !== view.source;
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
        ${view.edited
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
      .deferred=${editorDeferred}
      .entities=${view.entities} .rootEntityTypes=${view.rootEntityTypes} .scenario=${view.scenario.id}
      @ability-input=${(event: CustomEvent<string>) => view.updateDraft(event.detail)}
      @validation-change=${onValidationChange}></casl-ability-editor>
    ${dirty && validationFeedback[validation]
      ? html`<p class="policy-feedback meta" role="status">${validationFeedback[validation]}</p>`
      : nothing}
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

declare global {
  interface HTMLElementTagNameMap {
    "casl-authorization": Authorization;
  }
}
