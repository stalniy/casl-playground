import { LitElement, html, css, nothing } from "lit";
import { sharedStyles, panelStyles } from "../shared/styles";
import "./schema-editor";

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
export class SchemaSeeds extends LitElement {
  static properties = { view: { attribute: false } };
  view?: SchemaSeedsView;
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
      .schema-seeds .body {
        display: grid;
        gap: .55rem;
      }
      .schema-label {
        font-weight: 600;
        font-size: .84rem
      }
      .schema-heading, .schema-actions {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: .5rem
      }
      .schema-actions {
        justify-content: flex-end
      }
    `,
  ];

  render() {
    const view = this.view;
    if (!view) return nothing;
    return html`
      <section
        class="schema-seeds"
        data-active=${view.active}
        aria-label="Schema and seeds"
      >
        <div class="body">
          <label class="schema-label">Entity schema and relations · PostgreSQL · Built-in User table protected</label>
          <casl-schema-editor
            language="sql"
            .value=${view.sql}
            .readonlySql=${view.readonlySql}
            .theme=${view.theme}
            @schema-input=${(event: CustomEvent<string>) => view.updateSql(event.detail)}
          ></casl-schema-editor>
          <div class="schema-heading">
            <label class="schema-label">Seed collections · JSON</label>
            <button
              class="btn"
              ?disabled=${view.busy}
              @click=${view.generate}
            >Generate sample seeds</button>
          </div>
          <casl-schema-editor
            language="json"
            .value=${view.seeds}
            .theme=${view.theme}
            @schema-input=${(event: CustomEvent<string>) => view.updateSeeds(event.detail)}
          ></casl-schema-editor>
          ${view.error ? html`<p class="error" role="alert">${view.error}</p>` : nothing}
          ${view.status ? html`<p role="status">${view.status}</p>` : nothing}
          <div class="schema-actions">
            <button
              class="btn primary"
              ?disabled=${view.busy}
              @click=${view.apply}
            >Apply schema and seeds</button>
          </div>
        </div>
      </section>
    `;
  }
}
if (!customElements.get("casl-schema-seeds")) customElements.define("casl-schema-seeds", SchemaSeeds);
