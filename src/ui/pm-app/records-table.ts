import { LitElement, html, css, nothing, type PropertyValues } from "lit";
import { map } from "lit/directives/map.js";
import { repeat } from "lit/directives/repeat.js";
import { styleMap } from "lit/directives/style-map.js";
import type { EntityTypeMetadata, Row } from "../../app/domain.ts";
import { sharedStyles } from "../shared/styles.ts";
import { icon } from "../shared/icon.ts";
import { routeKey } from "./record-route.ts";
import { recordCell } from "./record-cell.ts";
import { recordActions } from "./record-actions.ts";
import type { Can } from "./permissions.ts";

export interface RecordsTableView {
  entity?: EntityTypeMetadata;
  entities: EntityTypeMetadata[];
  records: Record<string, Row[]>;
  loading: boolean;
  busy: boolean;
  userId?: string;
  can: Can;
  edit: (entity: EntityTypeMetadata, row?: Row) => void;
  remove: (entity: EntityTypeMetadata, row: Row) => void;
  inspect: (entity: EntityTypeMetadata, row: Row, navigate?: boolean) => void;
}

export class RecordsTable extends LitElement {
  static styles = [sharedStyles, css`
    :host {
      display: block;
      min-width: 0
    }
    .project-list-head svg {
      width: 1rem;
      height: 1rem;
      color: var(--accent)
    }
    .project-list-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: .45rem .7rem;
      padding: .78rem .85rem
    }
    .project-list-head h3 {
      font-size: 1.08rem;
      line-height: 1.25;
      letter-spacing: -.025em
    }
    .project-list-head .meta {
      margin-top: .13rem;
      font-size: .77rem
    }
    .project-list-head button {
      display: inline-flex;
      align-items: center;
      gap: .3rem
    }
    .dynamic-content {
      position: relative;
      min-width: 0
    }
    .records-progress {
      position: absolute;
      inset: 0 0 auto;
      height: 2px;
      overflow: hidden;
      pointer-events: none
    }
    .records-progress::after {
      content: '';
      display: block;
      height: 100%;
      width: 30%;
      background: var(--accent);
      animation: records-progress 1.15s ease-in-out 120ms infinite both
    }
    @keyframes records-progress {
      from {
        transform: translateX(-100%)
      }
      to {
        transform: translateX(334%)
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .records-progress::after {
        width: 100%;
        animation: none
      }
    }
    .dynamic-table-wrap {
      overflow: auto;
      max-height: 35rem
    }
    .dynamic-table {
      width: 100%;
      border-collapse: collapse;
      font-size: .8rem
    }
    .dynamic-table[data-placeholder-layout] {
      table-layout: fixed
    }
    .dynamic-table th, .dynamic-table td {
      text-align: left;
      padding: .45rem .55rem;
      border-top: 1px solid var(--border);
      white-space: nowrap
    }
    .dynamic-table th {
      background: var(--raised)
    }
    .record-placeholder td {
      height: var(--record-placeholder-height, 2.45rem)
    }
    .record-placeholder span {
      display: block;
      width: 65%;
      max-width: 5rem;
      height: .55rem;
      border-radius: .2rem;
      background: var(--border)
    }
    .record-placeholder:nth-child(even) span {
      width: 48%
    }
    .dynamic-table .id-column {
      width: 50px;
      max-width: 50px;
      overflow: hidden;
      text-overflow: ellipsis
    }
    .dynamic-actions-header,
    .dynamic-actions {
      width: 100px;
    }
    .dynamic-actions {
      display: flex;
      gap: .15rem
    }
    .dynamic-actions button {
      padding: .22rem;
      background: transparent;
    }
    @media (hover: hover) {
      .dynamic-actions button:not(:disabled):hover {
        color: var(--accent)
      }
      .dynamic-actions .delete-action:not(:disabled):hover {
        color: var(--danger)
      }
    }
    .dynamic-actions svg {
      width: 1rem;
      height: 1rem
    }
    .relation-link {
      border: 0;
      background: transparent;
      color: var(--accent);
      text-decoration: underline;
      padding: 0
    }
    .relation-link[aria-disabled=true] {
      color: inherit;
      text-decoration: none
    }
  `];

  static properties = { view: { attribute: false } };
  view?: RecordsTableView;
  #placeholderLayout?: { columns: number[]; width: number; height: number; rows: number };

  protected willUpdate(changed: PropertyValues<this>) {
    const previous = changed.get("view");
    const table = this.view?.entity?.table;
    if (!table || !previous || previous.entity?.table !== table
      || this.view?.records[table]) {
      this.#placeholderLayout = undefined;
    }
    else if (previous.records[table]?.length) {
      const wrapper = this.renderRoot.querySelector(".dynamic-table-wrap");
      const grid = wrapper?.querySelector("table");
      const height = grid?.tBodies[0]?.rows[0]?.getBoundingClientRect().height;
      if (wrapper && grid && height) {
        this.#placeholderLayout = {
          columns: Array.from(grid.tHead?.rows[0]?.cells ?? [], cell =>
            cell.getBoundingClientRect().width),
          width: grid.getBoundingClientRect().width,
          height,
          rows: Math.min(previous.records[table].length, Math.ceil(wrapper.clientHeight / height)),
        };
      }
    }
  }

  render() {
    const view = this.view;
    if (!view) return nothing;
    const entity = view.entity;
    const records = entity ? view.records[entity.table] : undefined;
    const rows = records ?? [];
    const columns = entity?.columns.filter(column => rows.length
      ? rows.some(row => view.can("read", entity, row, column.name))
      : view.can("read", entity, undefined, column.name)) ?? [];
    const placeholders = view.loading && !records;
    const placeholderLayout = placeholders ? this.#placeholderLayout : undefined;
    const layout = placeholderLayout?.columns.length === columns.length + 1
      ? placeholderLayout
      : undefined;
    const status = view.loading
      ? records ? "Refreshing records…" : "Loading records…"
      : records
        ? `${rows.length} visible ${rows.length === 1 ? "record" : "records"}`
        : "Records unavailable";
    const createRecord = () => {
      if (entity) view.edit(entity);
    };
    return html`
      <div class="dynamic-content">
        ${view.loading && entity
          ? html`
            <div
              class="records-progress"
              aria-hidden="true"
            ></div>`
          : nothing}
        ${entity
          ? html`
            <header class="project-list-head">
              <div>
                <h3>${entity.name}</h3>
                <p class="meta" role="status">${status}</p>
              </div>
              <button
                class="btn primary"
                ?disabled=${view.busy || !view.can("create", entity)}
                @click=${createRecord}
              >
                ${icon("plus")} New ${entity.name}
              </button>
            </header>
            <div class="dynamic-table-wrap" aria-busy=${view.loading}>
              <table
                class="dynamic-table"
                ?data-placeholder-layout=${!!layout}
                style=${styleMap({
                  "minWidth": layout ? `${layout.width}px` : undefined,
                  "--record-placeholder-height": layout ? `${layout.height}px` : undefined,
                })}
              >
                ${layout
                  ? html`
                    <colgroup>
                      ${map(layout.columns, width => html`<col style=${styleMap({ width: `${width}px` })}>`)}
                    </colgroup>`
                  : nothing}
                <thead>
                  <tr>
                        ${map(columns, column => html`<th class=${column.name === "id" ? "id-column" : nothing}>${column.name}</th>`)}
                    <th class="dynamic-actions-header">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${placeholders
                    ? Array.from({ length: placeholderLayout?.rows ?? 3 }, () => html`
                      <tr
                        class="record-placeholder"
                        aria-hidden="true"
                      >
                        ${map(columns, () => html`<td><span></span></td>`)}
                        <td><span></span></td>
                      </tr>`)
                    : repeat(
                        rows,
                        (row, index) => `${entity.table}/${entity.key.some(field => row[field] == null) ? `index/${index}` : routeKey(entity, row)}`,
                        (row) => {
                          return html`
                            <tr>
                              ${map(
                                columns,
                                column => html`<td class="${column.name === "id" ? "id-column" : nothing}">${recordCell(view, entity, column.name, row)}</td>`,
                              )}
                              <td>
                                ${recordActions(view, entity, row)}
                              </td>
                            </tr>`;
                        },
                      )}
                </tbody>
              </table>
            </div>`
          : nothing}
      </div>`;
  }
}
if (!customElements.get("casl-records-table"))
  customElements.define("casl-records-table", RecordsTable);
