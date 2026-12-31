import type { AnyAbility } from "@casl/ability";
import { LitElement, css, html, nothing } from "lit";
import type { RequestDraft } from "../services/client.ts";
import type { AbilityDefinition, EntitySchema, Scenario } from "../../app/domain.ts";
import { panelStyles, sharedStyles } from "../shared/styles.ts";
import "./permission-source.ts";
import "./resolved-rules.ts";
import { type ConfirmationView } from "./confirmation-dialog.ts";
import "./confirmation-dialog.ts";
import { AuthorizationDrafts } from "./authorization-drafts.ts";
import type { Theme } from "./chrome.ts";
import type { TypeScriptValidation } from "./monaco-setup.ts";
import "./scenario-picker.ts";

export interface AuthorizationEditorView extends EntitySchema {
  active: boolean;
  ready: boolean;
  ability: AnyAbility;
  scenario: Scenario;
  source: string;
  draft: string;
  theme: Theme;
  isDefault: boolean;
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
  static properties = { view: { attribute: false }, _restoreOpen: { state: true } };

  view!: AuthorizationView;
  private _restoreOpen = false;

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

  get source() {
    return this.#drafts.source;
  }

  get dirty() {
    return this.#drafts.dirty;
  }

  get busy() {
    return this.#drafts.busy;
  }

  get restoreState() {
    return this.#drafts.restoreState;
  }

  load(scope: string, policy: Pick<AbilityDefinition, "source" | "isDefault" | "rulesEvaluationError">) {
    this.#drafts.load(scope, policy);
    this.#changed();
  }

  invalidate() {
    this.#drafts.invalidate();
    this.#changed();
  }

  cancel() {
    this.#drafts.cancel();
    this.closeRestore();
  }

  closeRestore() {
    this._restoreOpen = false;
  }

  restore() {
    return this.#drafts.restore();
  }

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

  #inspectRules = () => this.#notify("authorization-inspect", "rules");

  #validationFor(source: string): TypeScriptValidation {
    const editor = this.renderRoot.querySelector("casl-permission-source");
    return editor?.validationFor(source, this.view, this.view.scenario.id) ?? "pending";
  }

  static styles = [
    sharedStyles,
    panelStyles,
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
    `,
  ];

  render() {
    if (!this.view) return nothing;
    const view = this.#drafts.view({
      ...this.view,
      restore: () => {
        this.#notify("authorization-restore");
        this._restoreOpen = true;
      },
      inspect: this.#inspectRules,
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
            <casl-permission-source .view=${view}
              .editorDeferred=${this.view.editorDeferred ?? false}></casl-permission-source>
            <casl-resolved-rules .rules=${view.ability.rules}
              .inspect=${this.#inspectRules}></casl-resolved-rules>
          </div>
        </div>
      </section>
      <casl-confirmation-dialog .view=${{
        open: this._restoreOpen,
        title: "Restore default ability?",
        description: "Replace the saved policy with the default ability. Your project data will be kept.",
        label: "Restore default",
        ready: this.view.ready,
        busy: this.restoreState.busy,
        error: this.restoreState.error,
        confirm: () => void this.restore(),
        dismiss: (event?: Event) => {
          event?.preventDefault();
          if (!this.restoreState.busy) this.closeRestore();
        },
      } satisfies ConfirmationView}></casl-confirmation-dialog>`;
  }
}

if (!customElements.get("casl-authorization")) customElements.define("casl-authorization", Authorization);

declare global {
  interface HTMLElementTagNameMap {
    "casl-authorization": Authorization;
  }
}
