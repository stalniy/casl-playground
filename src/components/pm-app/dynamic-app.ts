import { LitElement, html, css, nothing } from "lit";
import type { AnyAbility } from "@casl/ability";
import type { Entity, ForeignKey } from "../../api/db/model";
import { recordKey } from "../../api/db/model";
import type { Identity, ScenarioId } from "../../app/domain";
import type { RequestDraft } from "../../app/client";
import { inspectAbility } from "../../auth/enforcement";
import { sharedStyles, panelStyles, dialogStyles } from "../shared/styles";
import { icon } from "../shared/icon";
import { recordTitle } from "./record-title";

type Row = Record<string, string | number | null>;
type Mutation = { entity: Entity; row?: Row; remove?: boolean };
export interface DynamicView {
  active: boolean;
  entities: Entity[];
  records: Record<string, Row[]>;
  users: Identity[];
  user: Identity;
  ability: AnyAbility;
  scenario: ScenarioId;
  busy: boolean;
  selectIdentity: (id: string) => void;
  request: (draft: RequestDraft, operation: string) => Promise<void>;
}
const routeKey = (entity: Entity, row: Row) =>
  encodeURIComponent(JSON.stringify(recordKey(entity, row)));
const findTarget = (entities: Entity[], fk: ForeignKey) =>
  entities.find(entity => entity.table === fk.target);

export class DynamicApp extends LitElement {
  static styles = [sharedStyles, panelStyles, dialogStyles, css`
  .application { container: application / inline-size }
  .application .panel-head svg, .application .project-list-head svg { width: 1rem; height: 1rem; color: var(--accent) }
  .identity { display: flex; justify-content: space-between; gap: .55rem; align-items: center;
    flex-wrap: wrap; padding: .6rem .8rem; border-bottom: 1px solid var(--border) }
  .identity label { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; min-width: 0 }
  .identity select { max-width: 100% }
  .project-list-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: .45rem .7rem; padding: .78rem .85rem }
  .project-list-head h3 { font-size: 1.08rem; line-height: 1.25; letter-spacing: -.025em }
  .project-list-head .meta { margin-top: .13rem; font-size: .77rem }
  .project-list-head button { display: inline-flex; align-items: center; gap: .3rem }

    :host { display: block; min-width: 0 }
  .dynamic-nav { display: flex; gap: .1rem; overflow-x: auto; padding: .5rem; border-bottom: 1px solid var(--border); background: var(--raised) }
  .dynamic-nav button { display: flex; flex: 0 0 auto; align-items: center; gap: .5rem; text-align: left; border-color: transparent; background: transparent; font-size: .82rem }
  .dynamic-nav button[aria-current=page] { background: var(--accent-bg); color: var(--accent) }
  .dynamic-nav small { color: var(--muted) }
  .dynamic-content { min-width: 0 }
  .dynamic-table-wrap { overflow: auto; max-height: 35rem }
  .dynamic-table { width: 100%; border-collapse: collapse; font-size: .8rem }
  .dynamic-table th, .dynamic-table td { text-align: left; padding: .45rem .55rem; border-top: 1px solid var(--border); white-space: nowrap }
  .dynamic-table th { background: var(--raised) }
  .dynamic-actions { display: flex; gap: .15rem }
  .dynamic-actions button { padding: .22rem; background: transparent; border-color: transparent }
  .dynamic-actions svg { width: 1rem; height: 1rem }
  .relation-link { border: 0; background: transparent; color: var(--accent); text-decoration: underline; padding: 0 }
  .dynamic-dialog form { display: grid; gap: .65rem }
  .dynamic-dialog form label { display: grid; gap: .25rem }
  .dynamic-dialog form select[multiple] { min-width: 15rem }
  `];

  static properties = {
    view: { attribute: false },
    selected: { state: true },
    mutation: { state: true },
    inspected: { state: true },
    error: { state: true },
    saving: { state: true },
  };

  view?: DynamicView;
  selected = "";
  mutation?: Mutation;
  inspected?: { entity: Entity; row: Row };
  error = "";
  saving = false;

  get entity() {
    return (
      this.view?.entities.find(entity => entity.table === this.selected) ?? this.view?.entities[0]
    );
  }

  #can(action: "create" | "read" | "update" | "delete", entity: Entity, row?: Row) {
    const view = this.view!;
    const permissions = (row as unknown as { $permissions?: Record<string, boolean> } | undefined)
      ?.$permissions;
    if (permissions && action in permissions) return permissions[action];
    return inspectAbility(view.ability, view.scenario, action, entity.name, row).allowed;
  }

  #open(mutation?: Mutation, inspected?: { entity: Entity; row: Row }) {
    this.error = "";
    this.mutation = mutation;
    this.inspected = inspected;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLDialogElement>(".dynamic-dialog")?.showModal());
  }

  #close() {
    this.renderRoot.querySelector<HTMLDialogElement>(".dynamic-dialog")?.close();
    this.mutation = undefined;
    this.inspected = undefined;
    this.error = "";
  }

  async #send(draft: RequestDraft, operation: string, close = true) {
    this.saving = true;
    this.error = "";
    try {
      await this.view!.request(draft, operation);
      if (close) this.#close();
    }
    catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
    finally {
      this.saving = false;
    }
  }

  #related(fk: ForeignKey, row: Row) {
    const view = this.view!;
    if (fk.columns.some(column => row[column] === null)) return nothing;
    const target = findTarget(view.entities, fk);
    if (!target) return "Restricted record";
    const related = view.records[target.table]?.find(candidate =>
      fk.columns.every(
        (column, i) => candidate[fk.targetColumns[i] || target.key[i]] === row[column],
      ));
    if (!related) return "Restricted record";
    return html`<a
        class="relation-link"
        href=${`#${target.table}/${routeKey(target, related)}`}
        @click=${(event: Event) => {
          event.preventDefault();
          this.selected = target.table;
          this.#open(undefined, { entity: target, row: related });
        }}
      >${recordTitle(target, related)}</a
    >`;
  }

  #cell(entity: Entity, column: string, row: Row) {
    const fk = entity.foreignKeys.find(fk => fk.columns.includes(column));
    return fk
      ? fk.columns[0] === column
        ? this.#related(fk, row)
        : nothing
      : String(row[column] ?? "");
  }

  #inspectAttributes(entity: Entity, row: Row) {
    const visible = { ...row } as Record<string, unknown>;
    delete visible.$permissions;
    for (const fk of entity.foreignKeys) {
      if (fk.columns.some(column => row[column] === null)) continue;
      const target = findTarget(this.view!.entities, fk);
      const related
        = target
          && this.view!.records[target.table]?.some(candidate =>
            fk.columns.every(
              (column, i) => row[column] === candidate[fk.targetColumns[i] || target.key[i]],
            ));
      if (!related) for (const column of fk.columns) visible[column] = "Restricted record";
    }
    return visible;
  }

  #fields(entity: Entity, row?: Row) {
    const view = this.view!;
    const grouped = new Set(entity.foreignKeys.flatMap(fk => fk.columns));
    return html`${entity.columns
      .filter(column => !grouped.has(column.name)
        && !(!row && entity.key.length === 1 && entity.key[0] === "id"
          && column.name === "id" && column.defaultValue !== null))
      .map(
        column =>
          html`<label
            >${column.name}
              ${column.enumValues
                ? html`<select name=${column.name} ?required=${column.notNull}>
                ${!column.notNull ? html`<option value="">None</option>` : nothing}
                    ${column.enumValues.map(value => html`<option
                        value=${value}
                        ?selected=${row?.[column.name] === value}
                      >${value}</option>`)}
                  </select>`
                : html`
                  <input
                    name=${column.name}
                    .value=${String(row?.[column.name] ?? "")}
                    ?required=${column.notNull && column.defaultValue === null && !column.primaryKey}
                    ?disabled=${!!row
                    && (entity.key.includes(column.name)
                      || (entity.table === "users" && column.name === "id"))}
                    inputmode=${/INT|REAL|NUM|DEC/i.test(column.type) ? "decimal" : "text"}
                  />
              `}
            </label>`,
      )}
      ${(entity.arrayRelations ?? []).map((relation) => {
        const target = view.entities.find(item => item.table === relation.target);
        if (!target) return nothing;
        const options = view.records[target.table] ?? [];
        const payload = row as unknown as Record<string, unknown> | undefined;
        const restricted = Array.isArray(payload?.$restrictedRelations)
          && payload.$restrictedRelations.includes(relation.field);
        const selected = Array.isArray(payload?.[relation.field])
          ? payload[relation.field] as Row[]
          : [];
        return html`<label>${relation.field} → ${target.name}
          ${restricted ? html`<span>Contains a restricted assignment; selections are preserved.</span>` : nothing}
            <select
              multiple
              name=${`array:${relation.field}`}
              ?disabled=${restricted}
              size=${Math.min(Math.max(options.length, 2), 8)}
            >
              ${options.map(candidate => html`<option
                  value=${JSON.stringify(recordKey(target, candidate))}
                  ?selected=${selected.some(key => target.key.every(field => key[field] === candidate[field]))}
                >${recordTitle(target, candidate)}</option>`)}
            </select>
          </label>`;
      })}
      ${entity.foreignKeys.map((fk) => {
        const target = findTarget(view.entities, fk);
        if (!target) return nothing;
        const options = view.records[target.table] ?? [];
        const restricted
          = row
            && fk.columns.every(field => row[field] !== null)
            && !options.some(candidate =>
              fk.columns.every(
                (field, i) => row[field] === candidate[fk.targetColumns[i] || target.key[i]],
              ));
        return html`<label
          >${fk.columns.join(", ")} → ${target.name}
            <select
              name=${`fk:${fk.id}`}
              ?required=${fk.columns.some(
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
                        (field, i) =>
                          row?.[field] === candidate[fk.targetColumns[i] || target.key[i]],
                      )}
                    >
                      ${recordTitle(target, candidate)}
                    </option>`,
              )}
            </select>
          </label>`;
      })}
      ${row
        ? view.entities.flatMap(child =>
            child.foreignKeys
              .filter(fk => fk.target === entity.table && !(entity.arrayRelations ?? []).some(
                relation => relation.storage === child.table && relation.ownerForeignKey === fk.id,
              ))
              .map((fk) => {
                const children = view.records[child.table] ?? [];
                return html`<label
                  >${child.name} (${fk.columns.join(", ")})
                    <select
                      multiple
                      size=${Math.min(Math.max(children.length, 2), 8)}
                      name=${`inverse:${child.table}:${fk.id}`}
                    >
                      ${children.map(
                        candidate =>
                          html`<option
                              value=${JSON.stringify(recordKey(child, candidate))}
                              ?selected=${fk.columns.every(
                                (field, i) =>
                                  candidate[field] === row[fk.targetColumns[i] || entity.key[i]],
                              )}
                            >
                              ${recordTitle(child, candidate)}
                            </option>`,
                      )}
                    </select>
                  </label>`;
              }))
        : nothing}`;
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
    const data = new FormData(form);
    const assignments = row
      ? this.view!.entities.flatMap(child =>
          child.foreignKeys
            .filter(fk => fk.target === entity.table && !(entity.arrayRelations ?? []).some(
              relation => relation.storage === child.table && relation.ownerForeignKey === fk.id,
            ))
            .map((fk) => {
              const select = form.elements.namedItem(
                `inverse:${child.table}:${fk.id}`,
              ) as HTMLSelectElement | null;
              return select
                ? {
                    child,
                    fk,
                    selected: [...select.selectedOptions].map(option => JSON.parse(option.value)),
                  }
                : undefined;
            })
            .filter((item): item is { child: Entity; fk: ForeignKey; selected: Row[] } => !!item))
      : [];
    const values: Row = {};
    for (const column of entity.columns) {
      if (!data.has(column.name)) continue;
      const raw = String(data.get(column.name));
      if (!raw && !column.notNull) values[column.name] = null;
      else if (/INT|REAL|NUM|DEC/i.test(column.type) && raw) values[column.name] = Number(raw);
      else if (raw || column.notNull) values[column.name] = raw;
    }
    for (const fk of entity.foreignKeys) {
      const raw = String(data.get(`fk:${fk.id}`) ?? "");
      if (raw === "__preserve") continue;
      const selected = raw
        ? (JSON.parse(raw) as (string | number | null)[])
        : fk.columns.map(() => null);
      fk.columns.forEach((column, i) => {
        values[column] = selected[i];
      });
    }
    for (const relation of entity.arrayRelations ?? []) {
      const select = form.elements.namedItem(`array:${relation.field}`) as HTMLSelectElement | null;
      if (select && !select.disabled)
        (values as Record<string, unknown>)[relation.field] = [...select.selectedOptions]
          .map(option => JSON.parse(option.value));
    }
    const method = row ? "PATCH" : "POST";
    await this.#send(
      {
        method,
        path: row
          ? `/entities/${entity.table}/${routeKey(entity, row)}`
          : `/entities/${entity.table}`,
        body: JSON.stringify(values),
      },
      `${row ? "update" : "create"}-${entity.name}`,
      !row || !assignments.length,
    );
    if (this.error || !row) return;
    for (const { child, fk, selected } of assignments) {
      await this.#send(
        {
          method: "PATCH",
          path: `/entities/${entity.table}/${routeKey(entity, row)}/relations/${child.table}/${fk.id}`,
          body: JSON.stringify({ selected }),
        },
        `assign-${child.name}`,
        false,
      );
      if (this.error) return;
    }
    this.#close();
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
                  html`<option value=${user.id} ?selected=${user.id === view.user.id}>
                      ${user.name} (${user.role})
                    </option>`,
              )}
            </select></label
        >
        </div>
        <div class="dynamic-layout">
          <nav class="dynamic-nav" aria-label="Entities">
            ${view.entities.map(
              item =>
                html`<button
                    aria-current=${item.table === entity?.table ? "page" : "false"}
                    @click=${() => {
                      this.selected = item.table;
                    }}
                  >
                    ${item.name} <small>${view.records[item.table]?.length ?? 0}</small>
                  </button>`,
            )}
          </nav>
          <div class="dynamic-content">
            ${entity
              ? html`<header class="project-list-head">
                  <div>
                    <h3>${entity.name}</h3>
                    <p class="meta">${rows.length} visible records</p>
                  </div>
                  <button
                    class="primary"
                    ?disabled=${view.busy || !this.#can("create", entity)}
                    @click=${() => this.#open({ entity })}
                  >
                    ${icon("plus")} New ${entity.name}
                  </button>
                </header>
                <div class="dynamic-table-wrap">
                  <table class="dynamic-table">
                    <thead>
                      <tr>
                        ${entity.columns.map(column => html`<th>${column.name}</th>`)}
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${rows.map(
                        row =>
                          html`<tr>
                              ${entity.columns.map(
                                column => html`<td>${this.#cell(entity, column.name, row)}</td>`,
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
                                  ?disabled=${(entity.table === "users" && row.id === view.user.id)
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
          @close=${() => {
            this.mutation = undefined;
            this.inspected = undefined;
          }}
        >
          ${this.inspected
            ? html`<div class="dialog-head">
                <h2>
                  Resource attributes ·
                  ${recordTitle(
                    this.inspected.entity,
                    this.#inspectAttributes(this.inspected.entity, this.inspected.row),
                  )}
                </h2>
              </div>
              <div class="dialog-body">
                <pre>
${JSON.stringify(this.#inspectAttributes(this.inspected.entity, this.inspected.row), null, 2)}</pre
                >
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
                  <form @submit=${this.#submit}>
                    ${this.mutation.remove
                      ? html`<p>Delete this record?</p>`
                      : this.#fields(this.mutation.entity, this.mutation.row)}
                    ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
                    <div class="dialog-actions">
                      <button type="button" @click=${() => this.#close()}>Cancel</button>
                      <button
                        class=${this.mutation.remove ? "danger" : "primary"}
                        ?disabled=${this.saving}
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
