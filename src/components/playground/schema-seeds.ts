import { LitElement, html, css, nothing } from "lit";
import { sharedStyles, panelStyles } from "../shared/styles";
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
  static styles = [sharedStyles, panelStyles, css`
    :host { display: block; min-width: 0 }
    .panel[data-active=false] { display: none }
  .schema-seeds .body { display: grid; gap: .55rem; max-height: 48rem; overflow: auto }
  .schema-seeds .builtin-sql { white-space: pre-wrap; overflow-wrap: anywhere; padding: .6rem; background: var(--raised); border: 1px solid var(--border); border-radius: 6px; font-size: .75rem }
  .schema-label { font-weight: 600; font-size: .84rem }
  .schema-heading, .schema-actions { display: flex; justify-content: space-between; align-items: center; gap: .5rem }
  .schema-actions { justify-content: flex-end }
  `];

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
