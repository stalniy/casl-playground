import { LitElement, html, css, nothing } from "lit";
import { sharedStyles, panelStyles } from "../shared/styles.ts";
import "./schema-editor.ts";
import { SchemaDrafts } from "./schema-drafts.ts";
import type { RequestDraft } from "../services/client.ts";
import type { Theme } from "./chrome.ts";

export interface SchemaSeedsView {
  active: boolean;
  sql: string;
  readonlySql: string;
  seeds: string;
  theme: string;
  busy: boolean;
  error: string;
  status: string;
  updateSql: (value: string) => void;
  updateSeeds: (value: string) => void;
  generate: () => void;
  apply: () => void;
}
export interface SchemaSeedsContext {
  scope: () => string;
  theme: Theme;
  request: (draft: RequestDraft, operation: string) => Promise<Response>;
  applied: (response: Response) => Promise<void>;
  observe: (outcome: "success" | "error") => void;
}

export class SchemaSeeds extends LitElement {
  static properties = { context: { attribute: false }, _step: { state: true } };
  context?: SchemaSeedsContext;
  private _step: "schema" | "seeds" = "schema";
  readonly #drafts = new SchemaDrafts({
    scope: () => this.context!.scope(),
    request: (draft, operation) => this.context!.request(draft, operation),
    applied: response => this.context!.applied(response),
    observe: outcome => this.context!.observe(outcome),
    update: () => this.requestUpdate(),
  });

  load(scope: string, entitySchema: { sql: string; readonlySql: string; seeds: string }) {
    this.#drafts.load(scope, entitySchema);
    this.requestUpdate();
  }

  reset() {
    this.#drafts.reset();
    this._step = "schema";
    this.requestUpdate();
  }

  async #showEditor(step: "schema" | "seeds") {
    this._step = step;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>(".editor-title")?.focus();
  }

  #reviewSeeds() {
    return this.#showEditor("seeds");
  }

  #editSchema() {
    return this.#showEditor("schema");
  }

  static styles = [
    sharedStyles,
    panelStyles,
    css`
      :host {
        display: block;
        min-width: 0
      }
      .schema-seeds[data-active=false] {
        display: none
      }
      .body {
        display: grid;
        gap: .65rem;
      }
      .editor-title {
        font-size: .95rem;
        margin-block-end: .2rem;
      }
      .editor-tools {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: .5rem;
      }
      .editor-switch {
        background: transparent;
        color: var(--accent);
        text-decoration: underline;
        text-underline-offset: .2em;
      }
      .schema-detail {
        color: var(--muted);
        font-size: .8125rem;
        margin: 0;
      }
      .schema-heading, .schema-actions {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: .5rem;
      }
      .editors {
        display: grid;
      }
      casl-schema-editor {
        grid-area: 1 / 1;
      }
      casl-schema-editor[inert] {
        visibility: hidden;
      }
      .schema-actions {
        justify-content: flex-end;
      }
    `,
  ];

  render() {
    if (!this.context) return nothing;
    const view = this.#drafts.view(true, this.context.theme);
    const reviewingSeeds = this._step === "seeds";
    const updateSql = (event: CustomEvent<string>) => view.updateSql(event.detail);
    const updateSeeds = (event: CustomEvent<string>) => view.updateSeeds(event.detail);
    return html`
      <section
        class="schema-seeds"
        data-active=${view.active}
        aria-label="Schema and seeds"
      >
        <div class="body">
          <div class="schema-heading">
            <div>
              <h2 class="editor-title" tabindex="-1">${reviewingSeeds ? "Seed data" : "Schema"}</h2>
              <p class="schema-detail">${reviewingSeeds
                ? "Review the JSON records against the SQL draft before applying both."
                : "PostgreSQL · Built-in User table protected"}</p>
            </div>
            <div class="editor-tools">
              <button
                type="button"
                class="editor-switch"
                @click=${reviewingSeeds ? this.#editSchema : this.#reviewSeeds}
              >${reviewingSeeds ? "Back to schema" : "Review seeds"}</button>
              ${reviewingSeeds
                ? html`
                  <button
                    type="button"
                    class="btn"
                    ?disabled=${view.busy}
                    @click=${view.generate}
                  >Generate sample seeds</button>`
                : nothing}
            </div>
          </div>
          <div class="editors">
            <casl-schema-editor
              language="sql"
              ?inert=${reviewingSeeds}
              .deferred=${reviewingSeeds}
              .value=${view.sql}
              .readonlySql=${view.readonlySql}
              .theme=${view.theme}
              @schema-input=${updateSql}
            ></casl-schema-editor>
            <casl-schema-editor
              language="json"
              ?inert=${!reviewingSeeds}
              .deferred=${!reviewingSeeds}
              .value=${view.seeds}
              .theme=${view.theme}
              @schema-input=${updateSeeds}
            ></casl-schema-editor>
          </div>
          ${view.error ? html`<p class="error" role="alert">${view.error}</p>` : nothing}
          ${view.status ? html`<p role="status">${view.status}</p>` : nothing}
          <div class="schema-actions">
            ${reviewingSeeds
              ? html`
                <button
                  type="button"
                  class="btn primary"
                  ?disabled=${view.busy}
                  @click=${view.apply}
                >Apply schema and seeds</button>`
              : html`
                <button
                  type="button"
                  class="btn primary"
                  @click=${this.#reviewSeeds}
                >Review seeds</button>`}
          </div>
        </div>
      </section>
    `;
  }
}
if (!customElements.get("casl-schema-seeds")) customElements.define("casl-schema-seeds", SchemaSeeds);

declare global {
  interface HTMLElementTagNameMap {
    "casl-schema-seeds": SchemaSeeds;
  }
}
