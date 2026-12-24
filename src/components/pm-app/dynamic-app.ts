import { LitElement, html, css, nothing, type PropertyValues } from "lit";
import { repeat } from "lit/directives/repeat.js";
import type { AnyAbility } from "@casl/ability";
import type {
  EntitySchema,
  EntityType,
  ForeignKey,
  Identity,
  Row,
  ScenarioId,
} from "../../app/domain";
import { recordKey } from "../../utils";
import type { RequestDraft } from "../../app/client";
import { inspectAbility } from "../../auth/enforcement";
import { sharedStyles, panelStyles, dialogStyles } from "../shared/styles";
import { icon } from "../shared/icon";
import { recordTitle } from "./record-title";
import { RecordForm, fieldName, inputValue, type FormNode } from "./record-form";
import { loadFormRecords, managedFields, matchesReference } from "./references";

type Mutation = { entity: EntityType; row?: Row; remove?: boolean };
export interface DynamicView extends EntitySchema {
  active: boolean;
  records: Record<string, Row[]>;
  selected: string;
  selectEntity: (table: string) => void;
  loading: boolean;
  refreshing: boolean;
  scope: string;
  listRecords: (
    entity: EntityType,
    filters: URLSearchParams | undefined,
    signal: AbortSignal,
  ) => Promise<Row[]>;
  users: Identity[];
  user?: Identity;
  ability: AnyAbility;
  scenario: ScenarioId;
  busy: boolean;
  selectIdentity: (id: string) => void;
  request: (draft: RequestDraft, operation: string) => Promise<void>;
}
const routeKey = (entity: EntityType, row: Row) =>
  encodeURIComponent(JSON.stringify(recordKey(entity, row)));
const findTarget = (entities: EntityType[], fk: ForeignKey) =>
  entities.find(entity => entity.table === fk.target);

export class DynamicApp extends LitElement {
  static styles = [sharedStyles, panelStyles, dialogStyles, css`
    .application {
      container: application / inline-size
    }
    .application .panel-head svg, .application .project-list-head svg {
      width: 1rem;
      height: 1rem;
      color: var(--accent)
    }
    .identity {
      display: flex;
      justify-content: space-between;
      gap: .55rem;
      align-items: center;
      flex-wrap: wrap;
      padding: .6rem .8rem;
      border-bottom: 1px solid var(--border)
    }
    .identity label {
      display: flex;
      align-items: center;
      gap: .5rem;
      flex-wrap: wrap;
      min-width: 0
    }
    .identity select {
      max-width: 100%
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
    :host {
      display: block;
      min-width: 0
    }
    .dynamic-nav {
      display: flex;
      gap: .1rem;
      overflow-x: auto;
      padding: .5rem;
      border-bottom: 1px solid var(--border);
      background: var(--raised)
    }
    .dynamic-nav button {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      gap: .5rem;
      text-align: left;
      border-color: transparent;
      background: transparent;
      font-size: .82rem
    }
    .dynamic-nav button[aria-current=page] {
      background: var(--accent-bg);
      color: var(--accent)
    }
    .dynamic-nav small {
      color: var(--muted)
    }
    .dynamic-content {
      min-width: 0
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
    .dynamic-table th, .dynamic-table td {
      text-align: left;
      padding: .45rem .55rem;
      border-top: 1px solid var(--border);
      white-space: nowrap
    }
    .dynamic-table th {
      background: var(--raised)
    }
    .dynamic-table .id-column {
      width: 50px;
      max-width: 50px;
      overflow: hidden;
      text-overflow: ellipsis
    }
    .dynamic-actions {
      display: flex;
      gap: .15rem
    }
    .dynamic-actions button {
      padding: .22rem;
      background: transparent;
      border-color: transparent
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
    .dynamic-dialog form {
      display: grid;
      gap: .65rem
    }
    .dynamic-dialog form label {
      display: grid;
      gap: .25rem
    }
    fieldset {
      display: grid;
      gap: .65rem;
      min-width: 0;
      border: 0;
      padding: 0
    }
    .embedded-section, .embedded-record {
      border: 1px solid var(--border);
      padding: .65rem;
      border-radius: .35rem
    }
  `];

  static properties = {
    view: { attribute: false },
    mutation: { state: true },
    inspected: { state: true },
    error: { state: true },
    saving: { state: true },
    formLoading: { state: true },
    formRecords: { state: true },
  };

  view?: DynamicView;
  mutation?: Mutation;
  inspected?: { entity: EntityType; row: Row };
  error = "";
  saving = false;
  private formLoading = false;
  private formRecords?: Record<string, Row[]>;
  #form?: RecordForm;
  #formLoad?: AbortController;

  get entity() {
    const entities = this.view?.rootEntityTypes ?? [];
    return entities.find(entity => entity.table === this.view?.selected) ?? entities[0];
  }

  protected willUpdate(changed: PropertyValues<this>) {
    const previous = changed.get("view");
    if (previous && previous.scope !== this.view?.scope) this.#close();
  }

  disconnectedCallback() {
    this.#close();
    super.disconnectedCallback();
  }

  #can(action: "create" | "read" | "update" | "delete", entity: EntityType, row?: Row) {
    const view = this.view!;
    const permissions = (row as unknown as { $permissions?: Record<string, boolean> } | undefined)
      ?.$permissions;
    if (permissions && action in permissions) return permissions[action];
    return inspectAbility(view.ability, view.scenario, action, entity.name, row).allowed;
  }

  #open(mutation?: Mutation, inspected?: { entity: EntityType; row: Row }) {
    this.#formLoad?.abort();
    this.formRecords = undefined;
    this.formLoading = false;
    this.error = "";
    this.mutation = mutation;
    this.#form = mutation && !mutation.remove
      ? new RecordForm(
          this.view!.entities,
          mutation.entity,
          mutation.row,
        )
      : undefined;
    this.inspected = inspected;
    if (this.#form && mutation) void this.#loadForm(mutation);
    void this.updateComplete.then(() => {
      if (this.mutation || this.inspected)
        this.renderRoot.querySelector<HTMLDialogElement>(".dynamic-dialog")?.showModal();
    });
  }

  async #loadForm({ entity, row }: Mutation) {
    const controller = new AbortController();
    this.#formLoad = controller;
    this.formLoading = true;
    const view = this.view!;
    try {
      const records = await loadFormRecords(view, entity, row, (target, filters) =>
        view.listRecords(target, filters, controller.signal));
      if (!controller.signal.aborted) this.formRecords = records;
    }
    catch (error) {
      if (!controller.signal.aborted)
        this.error = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (!controller.signal.aborted) this.formLoading = false;
    }
  }

  #close() {
    this.#formLoad?.abort();
    this.formLoading = false;
    this.formRecords = undefined;
    this.saving = false;
    this.renderRoot.querySelector<HTMLDialogElement>(".dynamic-dialog")?.close();
    this.mutation = undefined;
    this.inspected = undefined;
    this.error = "";
  }

  async #send(draft: RequestDraft, operation: string) {
    const mutation = this.mutation;
    this.saving = true;
    this.error = "";
    try {
      await this.view!.request(draft, operation);
      if (this.mutation === mutation) this.#close();
    }
    catch (error) {
      if (this.mutation === mutation)
        this.error = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (this.mutation === mutation) this.saving = false;
    }
  }

  #related(fk: ForeignKey, row: Row) {
    const view = this.view!;
    if (fk.columns.some(column => row[column] == null)) return nothing;
    const target = findTarget(view.entities, fk);
    if (!target) return "Restricted record";
    const related = view.records[target.table]?.find(candidate =>
      matchesReference(fk, row, target, candidate));
    if (!related) return "Restricted record";
    return html`<a
        class="relation-link"
        href=${`#${target.table}/${routeKey(target, related)}`}
        @click=${(event: Event) => {
          event.preventDefault();
          view.selectEntity(target.table);
          this.#open(undefined, { entity: target, row: related });
        }}
      >${recordTitle(target, related)}</a
    >`;
  }

  #cell(entity: EntityType, column: string, row: Row) {
    const fk = entity.foreignKeys.find(fk => fk.columns.includes(column));
    return fk
      ? fk.columns[0] === column
        ? this.#related(fk, row)
        : nothing
      : String(row[column] ?? "");
  }

  #inspectAttributes(entity: EntityType, row: Row) {
    const visible = { ...row } as Record<string, unknown>;
    delete visible.$permissions;
    for (const fk of entity.foreignKeys) {
      if (fk.columns.some(column => row[column] == null)) continue;
      const target = findTarget(this.view!.entities, fk);
      const related
        = target
          && this.view!.records[target.table]?.some(candidate =>
            matchesReference(fk, row, target, candidate));
      if (!related) for (const column of fk.columns) visible[column] = "Restricted record";
    }
    return visible;
  }

  get #formEditable() {
    const { entity, row } = this.#form!.root;
    return row ? this.#can("update", entity, row) : this.#can("create", entity);
  }

  #fields(node: FormNode) {
    const { entity, row } = node;
    const editable = this.#formEditable;
    const view = this.view!;
    const grouped = new Set(entity.foreignKeys.flatMap(fk => fk.columns));
    const managed = managedFields(entity, node.bound);
    return html`<fieldset
        ?disabled=${!editable}
        aria-label=${`${entity.name} fields`}
        aria-describedby=${this.error.includes(`${entity.name}:`) ? "form-error" : nothing}
      >${entity.columns
        .filter(column => !managed.has(column.name) && !grouped.has(column.name)
          && !(!row && entity.key.length === 1 && entity.key[0] === "id"
            && column.name === "id" && column.defaultValue !== null))
        .map(
          column =>
            html`<label
              >${column.name}
                ${column.enumValues
                  ? html`<select
                      name=${fieldName(node, column.name)}
                      aria-label=${column.name}
                      ?disabled=${!!row && entity.key.includes(column.name)}
                      ?required=${column.notNull}
                    >
                ${!column.notNull ? html`<option value="">None</option>` : nothing}
                      ${column.enumValues.map(value => html`<option
                          value=${value}
                          ?selected=${(row?.[column.name]
                            ?? column.defaultValue?.match(/^'((?:[^']|'')*)'/)?.[1]?.replaceAll("''", "'")) === value}
                        >${value}</option>`)}
                    </select>`
                  : html`
                    <input
                      name=${fieldName(node, column.name)}
                      aria-label=${column.name}
                      .value=${inputValue(column, row)}
                      ?required=${column.notNull && column.defaultValue === null && !column.primaryKey}
                      ?disabled=${!!row
                      && (entity.key.includes(column.name)
                        || (entity.table === "users" && column.name === "id"))}
                      inputmode=${/INT|REAL|NUM|DEC/i.test(column.type) ? "decimal" : "text"}
                    />
              `}
              </label>`,
        )}
        ${entity.foreignKeys.map((fk) => {
          const visibleColumns = fk.columns.filter(column => !managed.has(column));
          if (!visibleColumns.length) return nothing;
          const target = findTarget(view.entities, fk);
          if (!target) return nothing;
          const options = (this.formRecords?.[target.table] ?? []).filter(candidate =>
            (entity.bindings ?? []).every(({ column, userField }) => {
              const index = fk.columns.indexOf(column);
              const value = row ? row[column] : view.user?.[userField];
              return index === -1
                || candidate[fk.targetColumns[index]] === value;
            }));
          const selectedValues = fk.columns.map(field => row?.[field]);
          const restricted
            = row
              && fk.columns.every(field => row[field] != null)
              && !options.some(candidate =>
                matchesReference(fk, row, target, candidate));
          return html`<label
            >${visibleColumns.join(", ")} → ${target.name}
              <select
                name=${fieldName(node, `fk:${fk.id}`)}
                ?disabled=${!!row && fk.columns.some(field => entity.key.includes(field))}
                ?required=${visibleColumns.some(
                  field => entity.columns.find(column => column.name === field)?.notNull,
                )}
              >
                <option value="">None</option>
                ${restricted
                  ? html`<option
                      value="__preserve"
                      selected
                    >Restricted record (keep current)</option>`
                  : nothing}
                ${options.map(
                  candidate =>
                    html`<option
                        value=${JSON.stringify(
                          fk.targetColumns.map((field, i) => candidate[field || target.key[i]]),
                        )}
                        ?selected=${fk.columns.every(
                          (_, i) =>
                            selectedValues[i] === candidate[fk.targetColumns[i] || target.key[i]],
                        )}
                      >
                        ${recordTitle(target, candidate)}
                      </option>`,
                )}
              </select>
            </label>`;
        })}
      </fieldset>`;
  }

  #formFields(node: FormNode): unknown {
    return html`${this.#fields(node)}${node.sections.map(section => html`
      <fieldset class="embedded-section">
        <legend>${section.field}${node.sections.filter(item => item.field === section.field).length > 1 ? ` (${section.fk.columns.join(", ")})` : ""}</legend>
        ${repeat(section.nodes, child => child.id, child => child.removed
          ? nothing
          : html`
            <fieldset class="embedded-record">
              <legend>${child.row ? child.entity.name : `New ${child.entity.name}`}</legend>
              ${this.#formFields(child)}
              <button
                type="button"
                ?disabled=${!this.#formEditable}
                @click=${() => {
                  child.removed = true;
                  this.requestUpdate();
                }}
              >Remove ${child.entity.name}</button>
            </fieldset>
        `)}
        <button type="button" ?disabled=${!this.#formEditable} @click=${() => {
          this.#form!.add(node, section);
          this.requestUpdate();
        }}>Add ${section.child.name}</button>
      </fieldset>
    `)}`;
  }

  async #submit(event: SubmitEvent) {
    event.preventDefault();
    const mutation = this.mutation!;
    const { entity, row } = mutation;
    if (mutation.remove) {
      await this.#send(
        { method: "DELETE", path: `/entities/${entity.table}/${routeKey(entity, row!)}` },
        `delete-${entity.name}`,
      );
      return;
    }
    const form = event.target as HTMLFormElement;
    await this.#send({
      method: "PUT",
      path: `/entities/${entity.table}`,
      body: JSON.stringify(this.#form!.draft(new FormData(form))),
    }, `save-${entity.name}`);
  }

  render() {
    const view = this.view;
    if (!view) return nothing;
    const entity = this.entity;
    const rows = entity ? view.records[entity.table] ?? [] : [];
    return html`<section
        class="panel application dynamic-app"
        data-active=${view.active}
        aria-label="Application"
      >
        <div class="panel-head"><h2>${icon("layout")} Application</h2></div>
        <div class="identity">
          <label
          >Acting as
            <select
              aria-label="Current user"
              @change=${(event: Event) =>
                view.selectIdentity((event.target as HTMLSelectElement).value)}
            >
              ${view.users.map(
                user =>
                  html`<option value=${user.id} ?selected=${user.id === view.user?.id}>
                      ${user.name} (${user.role})
                    </option>`,
              )}
            </select></label
        >
        </div>
        <div class="dynamic-layout">
          <nav class="dynamic-nav" aria-label="Entities">
            ${view.rootEntityTypes.map(
              item =>
                html`<button
                    aria-current=${item.table === entity?.table ? "page" : "false"}
                    ?disabled=${view.refreshing}
                    @click=${() => {
                      view.selectEntity(item.table);
                    }}
                  >
                    ${item.name}
                    ${item.table === entity?.table && !view.loading
                      ? html`<small>${rows.length}</small>`
                      : nothing}
                  </button>`,
            )}
          </nav>
          <div class="dynamic-content">
            ${entity
              ? html`<header class="project-list-head">
                  <div>
                    <h3>${entity.name}</h3>
                    <p class="meta">${view.loading ? "Loading records…" : `${rows.length} visible records`}</p>
                  </div>
                  <button
                    class="primary"
                    ?disabled=${view.busy || !this.#can("create", entity)}
                    @click=${() => this.#open({ entity })}
                  >
                    ${icon("plus")} New ${entity.name}
                  </button>
                </header>
                <div class="dynamic-table-wrap" ?hidden=${view.loading}>
                  <table class="dynamic-table">
                    <thead>
                      <tr>
                        ${entity.columns.map(column => html`<th class=${column.name === "id" ? "id-column" : nothing}>${column.name}</th>`)}
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${rows.map(
                        row =>
                          html`<tr>
                              ${entity.columns.map(
                                column => html`<td class=${column.name === "id" ? "id-column" : nothing}>${this.#cell(entity, column.name, row)}</td>`,
                              )}
                              <td class="dynamic-actions">
                                <button
                                  aria-label="Inspect ${entity.name}"
                                  title="Resource attributes"
                                  @click=${() => this.#open(undefined, { entity, row })}
                                >
                                  ◉
                                </button>
                                <button
                                  aria-label="Edit ${entity.name}"
                                  ?disabled=${!this.#can("update", entity, row)}
                                  @click=${() => this.#open({ entity, row })}
                                >
                                  ${icon("edit")}
                                </button>
                                <button
                                  aria-label="Delete ${entity.name}"
                                  ?disabled=${(entity.table === "users" && row.id === view.user?.id)
                                  || !this.#can("delete", entity, row)}
                                  @click=${() => this.#open({ entity, row, remove: true })}
                                >
                                  ${icon("delete")}
                                </button>
                              </td>
                            </tr>`,
                      )}
                    </tbody>
                  </table>
                </div>`
              : nothing}
          </div>
        </div>
        <dialog
          class="modal dynamic-dialog"
          @close=${(event: Event) => {
            if (!(event.currentTarget as HTMLDialogElement).open) this.#close();
          }}
        >
          ${this.inspected
            ? html`<div class="dialog-head">
                <h2>
                  Resource attributes ·
                  ${view.loading
                    ? this.inspected.entity.name
                    : recordTitle(
                        this.inspected.entity,
                        this.#inspectAttributes(this.inspected.entity, this.inspected.row),
                      )}
                </h2>
              </div>
              <div class="dialog-body">
                ${view.loading
                  ? html`<p>Loading records…</p>`
                  : html`<pre>
${JSON.stringify(this.#inspectAttributes(this.inspected.entity, this.inspected.row), null, 2)}</pre>`}
                <div class="dialog-actions">
                  <button @click=${() => this.#close()}>Close</button>
                </div>
              </div>`
            : this.mutation
              ? html` <div class="dialog-head">
                  <h2>
                    ${this.mutation.remove ? "Delete" : this.mutation.row ? "Edit" : "New"}
                    ${this.mutation.entity.name}
                  </h2>
                </div>
                <div class="dialog-body">
                  <form
                    @submit=${this.#submit}
                    aria-describedby=${this.error ? "form-error" : nothing}
                  >
                    ${this.mutation.remove
                      ? html`<p>Delete this record?</p>`
                      : this.formLoading
                        ? html`<p>Loading related records…</p>`
                        : this.formRecords ? this.#formFields(this.#form!.root) : nothing}
                    ${this.error
                      ? html`<p
                          id="form-error"
                          class="error"
                          role="alert"
                        >${this.error}</p>`
                      : nothing}
                    <div class="dialog-actions">
                      <button type="button" @click=${() => this.#close()}>Cancel</button>
                      <button
                        class=${this.mutation.remove ? "danger" : "primary"}
                        ?disabled=${this.saving || (!this.mutation.remove
                          && (!this.formRecords || !this.#formEditable))}
                      >
                        ${this.mutation.remove ? "Delete" : "Save"}
                      </button>
                    </div>
                  </form>
                </div>`
              : nothing}
        </dialog>
      </section>`;
  }
}
if (!customElements.get("casl-dynamic-app")) customElements.define("casl-dynamic-app", DynamicApp);
