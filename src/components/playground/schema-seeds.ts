import { LitElement, html, nothing } from "lit";
import { userSql } from "../../api/db/model";
import "./schema-editor";

export interface SchemaSeedsView {
  active: boolean;
  sql: string;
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
  protected createRenderRoot() { return this; }
  render() {
    const view = this.view;
    if (!view) return nothing;
    return html`<section
        class="panel schema-seeds"
        data-active=${view.active}
        aria-label="Schema and seeds"
      >
        <div class="panel-head"><h2>Schema / Seeds</h2></div>
        <div class="body"><p class="meta">Built-in User table (read-only context)</p><pre class="builtin-sql">${userSql};</pre>
          <label class="schema-label">Entity schema and relations · SQLite SQL</label>
          <casl-schema-editor language="sql" .value=${view.sql} .theme=${view.theme}
            @schema-input=${(event: CustomEvent<string>) => view.updateSql(event.detail)}></casl-schema-editor>
          <div class="schema-heading"><label class="schema-label">Seed collections · JSON</label><button
              ?disabled=${view.busy}
              @click=${view.generate}
            >Generate sample seeds</button></div>
          <casl-schema-editor language="json" .value=${view.seeds} .theme=${view.theme}
            @schema-input=${(event: CustomEvent<string>) => view.updateSeeds(event.detail)}></casl-schema-editor>
      ${view.error ? html`<p class="error" role="alert">${view.error}</p>` : nothing}
      ${view.status ? html`<p role="status">${view.status}</p>` : nothing}
          <div class="schema-actions"><button
              class="primary"
              ?disabled=${view.busy}
              @click=${view.apply}
            >Apply schema and seeds</button></div></div>
      </section>`;
  }
}
if (!customElements.get("casl-schema-seeds")) customElements.define("casl-schema-seeds", SchemaSeeds);
