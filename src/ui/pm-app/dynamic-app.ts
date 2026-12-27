import { LitElement, html, css, nothing, type PropertyValues, type TemplateResult } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { styleMap } from "lit/directives/style-map.js";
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
import type { RequestDraft } from "../services/client";
import type { RowWithPermissions } from "../../api";
import { inspectAbility } from "../../app/inspectAbility";
import { sharedStyles, panelStyles, dialogStyles } from "../shared/styles";
import { icon } from "../shared/icon";
import { recordTitle } from "./record-title";
import { RecordForm, fieldName, inputValue, type FormNode } from "./record-form";
import { loadFormRecords, managedFields, matchesReference } from "./references";

type Mutation = { entity: EntityType; row?: Row; remove?: boolean };
type FormField = {
  content: TemplateResult;
  relation?: boolean;
  editable: boolean;
  enum?: boolean;
};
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
    .identity-tenant {
      display: flex;
      align-items: baseline;
      gap: .4rem;
      min-width: 0;
      margin: 0;
      color: var(--muted);
      font-size: .77rem
    }
    .identity-tenant code {
      color: var(--text);
      overflow-wrap: anywhere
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
      color: var(--muted);
      min-width: 1ch;
      text-align: end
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
    .embedded-section {
      container-type: inline-size;
      display: block;
      min-width: 0
    }
    .embedded-heading, .embedded-actions, .embedded-removed {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: .25rem .5rem
    }
    .embedded-heading, .embedded-removed {
      justify-content: space-between
    }
    .embedded-heading h3 {
      margin: 0;
      font-size: inherit;
      font-weight: 650
    }
    .embedded-record {
      border-top: 1px solid var(--border);
      padding: .45rem 0
    }
    .embedded-record [hidden] {
      display: none
    }
    .embedded-row {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: .4rem .65rem
    }
    .embedded-row > label, .embedded-row > .read-only-field {
      flex: 1 1 6rem;
      min-width: 0
    }
    .embedded-row > .embedded-actions {
      margin-inline-start: auto;
      min-height: 2rem
    }
    .embedded-section button {
      background: transparent;
      border-color: transparent;
      padding: .3rem .4rem;
      font-size: .8rem
    }
    .embedded-section button:hover:not(:disabled) {
      background: var(--raised);
      border-color: var(--border)
    }
    .embedded-add, .embedded-undo {
      color: var(--accent)
    }
    .embedded-add, .embedded-details-toggle {
      display: inline-flex;
      align-items: center;
      gap: .25rem
    }
    .embedded-add svg, .embedded-details-toggle svg {
      width: .85rem;
      height: .85rem
    }
    .embedded-details-toggle[aria-expanded=true] svg {
      transform: rotate(90deg)
    }
    .embedded-row label, .embedded-details label, .read-only-field > span:first-child,
    .embedded-empty, .embedded-removed {
      font-size: .8rem;
      color: var(--muted)
    }
    .read-only-field {
      display: grid;
      gap: .25rem
    }
    .read-only-field > span:last-child {
      min-height: 2rem;
      display: flex;
      align-items: center;
      overflow-wrap: anywhere
    }
    .embedded-row input, .embedded-row select, .embedded-details input, .embedded-details select {
      min-width: 0;
      width: 100%
    }
    .embedded-row select {
      padding-inline: .5rem 1.25rem;
      background-position: calc(100% - 10px) 51%, calc(100% - 6px) 51%
    }
    .embedded-details {
      padding: .35rem 0 .25rem;
      margin-inline-start: .65rem
    }
    .embedded-details:not([hidden]), .embedded-extra-fields {
      display: grid;
      gap: .6rem
    }
    .embedded-extra-fields {
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr))
    }
    .embedded-empty {
      margin: .25rem 0
    }
    @container (max-width: 24rem) {
      .embedded-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        align-items: start
      }
      .embedded-row > .embedded-actions {
        margin-inline-start: 0
      }
      .embedded-details {
        margin-inline-start: 0
      }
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
  #expanded = new Set<number>();
  #placeholderLayout?: { columns: number[]; width: number; height: number; rows: number };

  get entity() {
    const entities = this.view?.rootEntityTypes ?? [];
    return entities.find(entity => entity.table === this.view?.selected) ?? entities[0];
  }

  protected willUpdate(changed: PropertyValues<this>) {
    const previous = changed.get("view");
    if (previous && previous.scope !== this.view?.scope) this.#close();
    const table = this.entity?.table;
    if (!table || !previous || previous.selected !== this.view?.selected
      || this.view.records[table]) {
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

  disconnectedCallback() {
    this.#close();
    super.disconnectedCallback();
  }

  #can(action: "create" | "read" | "update" | "delete", entity: EntityType, row?: Row, field?: string) {
    const view = this.view!;
    const permissions = (row as RowWithPermissions | undefined)?.$permissions;
    const permission = action === "create" ? undefined : permissions?.[action];
    if (permission !== undefined) {
      if (typeof permission === "boolean") return permission;
      if (field === undefined) return permission.allowed;
      const fieldAllowed = Object.hasOwn(permission.fields, field)
        ? permission.fields[field]
        : permission.defaultFieldAllowed;
      return permission.allowed && fieldAllowed;
    }
    return inspectAbility(view.ability, view.scenario, action, entity.name, row, field).allowed;
  }

  #open(mutation?: Mutation, inspected?: { entity: EntityType; row: Row }) {
    this.#formLoad?.abort();
    this.formRecords = undefined;
    this.formLoading = false;
    this.error = "";
    this.#expanded.clear();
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
    const canRead = (field: string) => this.#can("read", target, related, field);
    if (fk.targetColumns.some(field => !canRead(field))) return "Restricted record";
    const title = recordTitle(target, related, canRead);
    if (target.key.some(field => related[field] == null || !canRead(field))) return title;
    return html`<a
        class="relation-link"
        href=${`#${target.table}/${routeKey(target, related)}`}
        aria-disabled=${view.busy ? "true" : nothing}
        tabindex=${view.busy ? "-1" : nothing}
        @click=${(event: Event) => {
          event.preventDefault();
          if (this.view?.busy) return;
          view.selectEntity(target.table);
          this.#open(undefined, { entity: target, row: related });
        }}
      >${title}</a
    >`;
  }

  #cell(entity: EntityType, column: string, row: Row) {
    if (!this.#can("read", entity, row, column)) return "Restricted";
    const fk = entity.foreignKeys.find(fk => fk.columns.includes(column));
    if (fk && fk.columns.some(field => !this.#can("read", entity, row, field))) {
      return String(row[column] ?? "");
    }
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
    return row
      ? this.#can("update", entity, row) && entity.key.every(field => row[field] != null && this.#can("read", entity, row, field))
      : this.#can("create", entity);
  }

  #fields(node: FormNode, path = "", readOnlyReason?: string): FormField[] {
    const { entity, row } = node;
    const root = this.#form!.root;
    const embedded = !!node.parent;
    const can = (action: "read" | "update" | "create", field: string) =>
      this.#can(action, root.entity, root.row, `${path}${field}`);
    const view = this.view!;
    const grouped = new Set(entity.foreignKeys.flatMap(fk => fk.columns));
    const managed = managedFields(entity, node.bound);
    const columns = entity.columns
      .filter(column => !managed.has(column.name) && !grouped.has(column.name)
        && (root.row ? can("read", column.name) : can("create", column.name))
        && !(!row && entity.key.length === 1 && entity.key[0] === "id"
          && column.name === "id" && column.defaultValue !== null))
      .map((column) => {
        const immutable = !!row && (entity.key.includes(column.name)
          || (entity.table === "users" && column.name === "id"));
        const denied = !!root.row && !can("update", column.name);
        const locked = immutable || denied || !!readOnlyReason;
        const title = readOnlyReason ?? (denied
          ? "Read-only: Update permission denied."
          : immutable ? "Read-only: Primary keys cannot be changed." : nothing);
        return {
          editable: !locked,
          enum: !!column.enumValues,
          content: html`<label title=${title}
            >${embedded && column.name === "role" ? "Role" : column.name}
              ${column.enumValues
                ? html`<select
                    name=${fieldName(node, column.name)}
                    aria-label=${column.name}
                    ?disabled=${locked}
                    title=${title}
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
                    ?disabled=${locked}
                    title=${title}
                    inputmode=${/INT|REAL|NUM|DEC/i.test(column.type) ? "decimal" : "text"}
                  />
              `}
            </label>`,
        };
      });
    const relations = entity.foreignKeys.flatMap((fk) => {
      const visibleColumns = fk.columns.filter(column => !managed.has(column));
      if (!visibleColumns.length) return [];
      if (root.row
        ? fk.columns.some(field => !can("read", field))
        : visibleColumns.some(field => !can("create", field))) return [];
      const target = findTarget(view.entities, fk);
      if (!target) return [];
      const options = (this.formRecords?.[target.table] ?? []).filter(candidate =>
        fk.targetColumns.every(field => this.#can("read", target, candidate, field))
        && (entity.bindings ?? []).every(({ column, userField }) => {
          const index = fk.columns.indexOf(column);
          const value = row ? row[column] : view.user?.[userField];
          return index === -1
            || candidate[fk.targetColumns[index]] === value;
        }));
      const selectedValues = fk.columns.map(field => row?.[field]);
      const related = row && options.find(candidate =>
        matchesReference(fk, row, target, candidate));
      const restricted = row && fk.columns.every(field => row[field] != null) && !related;
      const immutable = !!row && fk.columns.some(field => entity.key.includes(field));
      const denied = !!root.row && visibleColumns.some(field => !can("update", field));
      const locked = immutable || denied || !!readOnlyReason;
      const title = readOnlyReason ?? (denied
        ? "Read-only: Update permission denied."
        : immutable ? "Read-only: Primary keys cannot be changed." : nothing);
      const schemaLabel = `${visibleColumns.join(", ")} → ${target.name}`;
      const label = embedded && ((target.table === "users" && visibleColumns.join() === "userId")
        || (target.table === "projects" && visibleColumns.join() === "projectId"))
        ? target.name
        : schemaLabel;
      const content = embedded && locked
        ? html`<div class="read-only-field" title=${title}>
            <span>${label}</span>
            <span>${related ? recordTitle(target, related, field => this.#can("read", target, related, field)) : restricted ? "Restricted record" : "None"}</span>
          </div>`
        : html`<label title=${title}
          >${label}
            <select
              name=${fieldName(node, `fk:${fk.id}`)}
              ?disabled=${locked}
              title=${title}
              ?required=${visibleColumns.some(
                field => entity.columns.find(column => column.name === field)?.notNull,
              )}
            >
              <option value="">${embedded && !row ? `Select ${target.name.toLowerCase()}` : "None"}</option>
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
                      ${recordTitle(target, candidate, field => this.#can("read", target, candidate, field))}
                    </option>`,
              )}
            </select>
          </label>`;
      return [{ content, relation: true, editable: !locked }];
    });
    return [...columns, ...relations];
  }

  #formFields(node: FormNode) {
    return html`<fieldset
        ?disabled=${!this.#formEditable}
        aria-label=${`${node.entity.name} fields`}
        aria-describedby=${this.error.includes(`${node.entity.name}:`) ? "form-error" : nothing}
      >${this.#fields(node).map(field => field.content)}</fieldset>
      ${this.#embeddedSections(node)}`;
  }

  #embeddedSections(node: FormNode, path = "", readOnlyReason?: string): TemplateResult[] {
    const root = this.#form!.root;
    return node.sections.map((section, index) => {
      const collectionPath = `${path}${section.field}`;
      const childPath = `${collectionPath}.`;
      const unreadableLink = !!root.row && (
        section.fk.targetColumns.some(field => (node.row && !Object.hasOwn(node.row, field))
          || !this.#can("read", root.entity, root.row, `${path}${field}`))
        || section.fk.columns.some(field =>
          section.nodes.some(child => child.row && !Object.hasOwn(child.row, field))
          || !this.#can("read", root.entity, root.row, `${childPath}${field}`))
      );
      const sectionReadOnlyReason = readOnlyReason
        ?? (unreadableLink ? "Read-only: Relationship key is restricted." : undefined);
      const collectionReadOnlyReason = this.#can(root.row ? "update" : "create", root.entity, root.row, collectionPath)
        ? undefined
        : "Read-only: Collection permission denied.";
      const addReadOnlyReason = sectionReadOnlyReason ?? collectionReadOnlyReason;
      const heading = `section-${node.id}-${index}`;
      const members = section.field === "members" && section.child.table === "project_memberships";
      const title = members ? "Members" : section.field;
      const qualifier = node.sections.filter(item => item.field === section.field).length > 1
        ? ` (${section.fk.columns.join(", ")})`
        : "";
      return html`<section class="embedded-section" aria-labelledby=${heading} role="group">
          <div class="embedded-heading">
            <h3 id=${heading}>${title}${qualifier}</h3>
            <button
              class="btn embedded-add"
              type="button"
              ?disabled=${!this.#formEditable || !!addReadOnlyReason}
              title=${addReadOnlyReason ?? nothing}
              @click=${() => {
                const child = this.#form!.add(node, section);
                this.requestUpdate();
                this.#focusRow(child);
              }}
            >${icon("plus")} ${members ? "Add member" : `Add ${section.child.name}`}</button>
          </div>
          ${section.nodes.some(child => !child.removed)
            ? nothing
            : html`
              <p class="embedded-empty">${members ? "No members yet." : "No records yet."}</p>`}
          ${repeat(section.nodes, child => child.id, (child) => {
            const unreadableKey = !!child.row && child.entity.key.some(field =>
              child.row![field] == null || !this.#can("read", root.entity, root.row, `${childPath}${field}`));
            const childReadOnlyReason = sectionReadOnlyReason
              ?? (unreadableKey ? "Read-only: Primary key is restricted." : undefined);
            return this.#embeddedRecord(
              child,
              childPath,
              childReadOnlyReason,
              collectionReadOnlyReason,
            );
          })}
        </section>`;
    });
  }

  #embeddedRecord(
    child: FormNode,
    path: string,
    readOnlyReason?: string,
    collectionReadOnlyReason?: string,
  ) {
    const fields = this.#fields(child, path, readOnlyReason);
    const removeReadOnlyReason = readOnlyReason ?? collectionReadOnlyReason;
    const ordered = [
      ...fields.filter(field => field.relation),
      ...fields.filter(field => !field.relation && field.editable && field.enum),
      ...fields.filter(field => !field.relation && field.editable && !field.enum),
      ...fields.filter(field => !field.relation && !field.editable),
    ];
    const inline = ordered.slice(0, 3);
    const extra = ordered.slice(3);
    const hasDetails = extra.length > 0 || child.sections.length > 0;
    const expanded = this.#expanded.has(child.id);
    const detailsId = `details-${child.id}`;
    return html`<div class="embedded-record" id=${`embedded-${child.id}`}>
        <fieldset
          ?hidden=${child.removed}
          ?disabled=${child.removed || !this.#formEditable}
          aria-label=${child.row ? `${child.entity.name} fields` : `New ${child.entity.name}`}
          aria-describedby=${this.error.includes(`${child.entity.name}:`) ? "form-error" : nothing}
        >
          <div class="embedded-row">
            ${inline.map(field => field.content)}
            <div class="embedded-actions">
              ${hasDetails
                ? html`<button class="btn embedded-details-toggle" type="button"
                    aria-controls=${detailsId} aria-expanded=${String(expanded)} @click=${() => {
                      if (expanded) this.#expanded.delete(child.id);
                      else this.#expanded.add(child.id);
                      this.requestUpdate();
                    }}>${icon("chevronRight")} Details</button>`
                : nothing}
              <button class="btn" type="button" ?disabled=${!!removeReadOnlyReason}
                title=${removeReadOnlyReason ?? nothing} @click=${() => {
                  child.removed = true;
                  this.requestUpdate();
                  this.#focusRow(child, ".embedded-undo");
                }}>Remove</button>
            </div>
          </div>
          ${hasDetails
            ? html`<div class="embedded-details" id=${detailsId}
                data-record-id=${child.id} ?hidden=${!expanded}>
          ${extra.length ? html`<div class="embedded-extra-fields">${extra.map(field => field.content)}</div>` : nothing}
                ${this.#embeddedSections(child, path, readOnlyReason)}
              </div>`
            : nothing}
        </fieldset>
        ${child.removed
          ? html`<div class="embedded-removed">
              <span>${child.row ? "Marked for removal" : "Draft removed"}</span>
              <button class="btn embedded-undo" type="button" @click=${() => {
                child.removed = false;
                this.requestUpdate();
                this.#focusRow(child);
              }}>Undo</button>
            </div>`
          : nothing}
      </div>`;
  }

  #focusRow(child: FormNode, selector = ".embedded-row :is(input, select, button):enabled") {
    void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLElement>(`#embedded-${child.id} ${selector}`)?.focus();
    });
  }

  #revealInvalidField(event: Event) {
    if (!(event.target instanceof HTMLElement)) return;
    for (let parent = event.target.parentElement; parent; parent = parent.parentElement) {
      if (!parent.matches(".embedded-details[hidden]")) continue;
      this.#expanded.add(Number(parent.dataset.recordId));
      parent.hidden = false;
    }
    this.requestUpdate();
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
    const records = entity ? view.records[entity.table] : undefined;
    const rows = records ?? [];
    const columns = entity?.columns.filter(column => rows.length
      ? rows.some(row => this.#can("read", entity, row, column.name))
      : this.#can("read", entity, undefined, column.name)) ?? [];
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
              aria-describedby=${view.user ? "actor-tenant" : nothing}
              @change=${(event: Event) =>
                view.selectIdentity((event.target as HTMLSelectElement).value)}
            >
              ${view.users.map(
                user =>
                  html`<option value=${user.id} ?selected=${user.id === view.user?.id}>
                      ${user.name} (${user.role})
                    </option>`,
              )}
            </select>
          </label>
          ${view.user
            ? html`<p
                class="identity-tenant"
                id="actor-tenant"
              >Tenant ID <code>${view.user.tenantId}</code></p>`
            : nothing}
        </div>
        <div class="dynamic-layout">
          <nav class="dynamic-nav" aria-label="Entities">
            ${view.rootEntityTypes.map(
              item =>
                html`
                  <button
                    class="btn"
                    aria-current=${item.table === entity?.table ? "page" : "false"}
                    ?disabled=${view.refreshing}
                    @click=${() => {
                      view.selectEntity(item.table);
                    }}
                  >
                    ${item.name}
                  </button>`,
            )}
          </nav>
          <div class="dynamic-content">
            ${view.loading && entity
              ? html`<div
                  class="records-progress"
                  aria-hidden="true"
                ></div>`
              : nothing}
            ${entity
              ? html`<header class="project-list-head">
                  <div>
                    <h3>${entity.name}</h3>
                    <p class="meta" role="status">${status}</p>
                  </div>
                  <button
                    class="btn primary"
                    ?disabled=${view.busy || !this.#can("create", entity)}
                    @click=${() => this.#open({ entity })}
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
                          ${layout.columns.map(width => html`<col style=${styleMap({ width: `${width}px` })}>`)}
                        </colgroup>`
                      : nothing}
                    <thead>
                      <tr>
                        ${columns.map(column => html`<th class=${column.name === "id" ? "id-column" : nothing}>${column.name}</th>`)}
                        <th class="dynamic-actions-header">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${placeholders
                        ? Array.from({ length: placeholderLayout?.rows ?? 3 }, () => html`<tr
                            class="record-placeholder"
                            aria-hidden="true"
                          >
                            ${columns.map(() => html`<td><span></span></td>`)}
                            <td><span></span></td>
                          </tr>`)
                        : repeat(
                            rows,
                            (row, index) => `${entity.table}/${entity.key.some(field => row[field] == null) ? `index/${index}` : routeKey(entity, row)}`,
                            (row) => {
                              const keyRestricted = entity.key.some(field =>
                                row[field] == null || !this.#can("read", entity, row, field));
                              return html`
                                <tr>
                                  ${columns.map(
                                    column => html`<td class="${column.name === "id" ? "id-column" : nothing}">${this.#cell(entity, column.name, row)}</td>`,
                                  )}
                                  <td>
                                    <div class="dynamic-actions">
                                      <button
                                        aria-label="Inspect ${entity.name}"
                                        title="Resource attributes"
                                        ?disabled=${view.busy}
                                        @click=${() => this.#open(undefined, { entity, row })}
                                      >
                                        ${icon("eye")}
                                      </button>
                                      <button
                                        aria-label="Edit ${entity.name}"
                                        title=${keyRestricted ? "Primary key is restricted." : nothing}
                                        ?disabled=${view.busy || !this.#can("update", entity, row)
                                        || keyRestricted}
                                        @click=${() => this.#open({ entity, row })}
                                      >
                                        ${icon("edit")}
                                      </button>
                                      <button
                                        class="delete-action"
                                        aria-label="Delete ${entity.name}"
                                        title=${keyRestricted ? "Primary key is restricted." : nothing}
                                        ?disabled=${view.busy || (entity.table === "users" && row.id === view.user?.id)
                                        || !this.#can("delete", entity, row)
                                        || keyRestricted}
                                        @click=${() => this.#open({ entity, row, remove: true })}
                                      >
                                        ${icon("delete")}
                                      </button>
                                    </div>
                                  </td>
                                </tr>`;
                            },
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
                  <button class="btn" @click=${() => this.#close()}>Close</button>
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
                    @invalid=${{ handleEvent: (event: Event) => this.#revealInvalidField(event), capture: true }}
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
                      <button
                        class="btn"
                        type="button"
                        @click=${() => this.#close()}
                      >Cancel</button>
                      <button
                        class="btn ${this.mutation.remove ? "danger" : "primary"}"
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
