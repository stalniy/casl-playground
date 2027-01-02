import { html, nothing, type TemplateResult } from "lit";
import { map } from "lit/directives/map.js";
import type { Column, EntityTypeMetadata, ForeignKey, Identity, Row } from "../../app/domain.ts";
import { fieldName, inputValue, type FormNode } from "./record-form.ts";
import { managedFields, matchesReference } from "./references.ts";
import { recordTitle } from "./record-title.ts";
import type { Can } from "./permissions.ts";

type FormField = {
  content: TemplateResult;
  relation?: boolean;
  editable: boolean;
  enum?: boolean;
};

export interface FieldView {
  root: FormNode;
  entities: EntityTypeMetadata[];
  records?: Record<string, Row[]>;
  loading: boolean;
  user?: Identity;
  can: Can;
}

export function formFields(
  view: FieldView,
  node: FormNode,
  path = "",
  readOnlyReason?: string,
): FormField[] {
  const { entity, row } = node;
  const root = view.root;
  const can = (action: "read" | "update" | "create", field: string) =>
    view.can(action, root.entity, root.row, `${path}${field}`);
  const grouped = new Set(entity.foreignKeys.flatMap(fk => fk.columns));
  const managed = managedFields(entity, node.bound);
  const columns = entity.columns
    .filter(column => !managed.has(column.name) && !grouped.has(column.name)
      && (root.row ? can("read", column.name) : can("create", column.name))
      && (row || !column.primaryKey || column.defaultValue === null))
    .map(column => scalarField(node, column, !!root.row && !can("update", column.name), readOnlyReason));
  const relations = entity.foreignKeys.flatMap(fk =>
    referenceField(view, node, fk, path, readOnlyReason));
  return [...columns, ...relations];
}

function scalarField(
  node: FormNode,
  column: Column,
  denied: boolean,
  readOnlyReason?: string,
): FormField {
  const { entity, row } = node;
  const embedded = !!node.parent;
  const immutable = !!row && (entity.key.includes(column.name)
    || (entity.table === "users" && column.name === "id"));
  const locked = immutable || denied || !!readOnlyReason;
  const { kind } = column.type;
  const numeric = kind === "integer" || kind === "decimal" || kind === "float";
  const title = readOnlyReason ?? (denied
    ? "Read-only: Update permission denied."
    : immutable ? "Read-only: Primary keys cannot be changed." : nothing);
  return {
    editable: !locked,
    enum: column.type.kind === "enum",
    content: html`
      <label title=${title}
      >${embedded && column.name === "role" ? "Role" : column.name}
        ${column.type.kind === "enum"
          ? html`
            <select
              name=${fieldName(node, column.name)}
              aria-label=${column.name}
              ?disabled=${locked}
              title=${title}
              ?required=${column.notNull}
            >
                ${!column.notNull ? html`<option value="">None</option>` : nothing}
              ${map(column.type.values, value => html`
                <option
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
              ?required=${column.notNull && column.defaultValue === null}
              ?disabled=${locked}
              title=${title}
              inputmode=${numeric ? "decimal" : "text"}
            />
              `}
      </label>`,
  };
}

function referenceField(
  view: FieldView,
  node: FormNode,
  fk: ForeignKey,
  path: string,
  readOnlyReason?: string,
): FormField[] {
  const { entity, row } = node;
  const root = view.root;
  const embedded = !!node.parent;
  const managed = managedFields(entity, node.bound);
  const can = (action: "read" | "update" | "create", field: string) =>
    view.can(action, root.entity, root.row, `${path}${field}`);
  const visibleColumns = fk.columns.filter(column => !managed.has(column));
  if (!visibleColumns.length) return [];
  if (root.row
    ? fk.columns.some(field => !can("read", field))
    : visibleColumns.some(field => !can("create", field))) return [];
  const target = view.entities.find(entity => entity.table === fk.target);
  if (!target) return [];
  const unavailable = !view.records;
  const pendingText = view.loading ? "Loading…" : "Unavailable";
  const options = (view.records?.[target.table] ?? []).filter(candidate =>
    fk.targetColumns.every(field => view.can("read", target, candidate, field))
    && fk.columns.every((column, i) =>
      !row || !node.bound?.columns.includes(column)
      || row[column] === candidate[fk.targetColumns[i]])
    && (entity.bindings ?? []).every(({ column, userField }) => {
      const index = fk.columns.indexOf(column);
      const value = row ? row[column] : view.user?.[userField];
      return index === -1
        || candidate[fk.targetColumns[index]] === value;
    }));
  const selectedValues = fk.columns.map(field => row?.[field]);
  const related = row && options.find(candidate =>
    matchesReference(fk, row, target, candidate));
  const restricted = !unavailable && !related && row
    && fk.columns.every(field => row[field] != null);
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
    ? html`
      <div class="read-only-field" title=${title}>
        <span>${label}</span>
        <span aria-busy=${view.loading}>${unavailable
          ? pendingText
          : related ? recordTitle(target, related, field => view.can("read", target, related, field)) : restricted ? "Restricted record" : "None"}</span>
      </div>`
    : html`
      <label title=${title}
      >${label}
        <select
          name=${fieldName(node, `fk:${fk.id}`)}
          ?disabled=${locked || unavailable}
          aria-busy=${view.loading}
          title=${title}
          ?required=${visibleColumns.some(
            field => entity.columns.find(column => column.name === field)?.notNull,
          )}
        >
          <option value="">${unavailable ? pendingText : embedded && !row ? `Select ${target.name.toLowerCase()}` : "None"}</option>
          ${restricted
            ? html`
              <option
                value="__preserve"
                selected
              >Restricted record (keep current)</option>`
            : nothing}
          ${map(
            options,
            candidate =>
              html`
                <option
                  value=${JSON.stringify(
                    fk.targetColumns.map((field, i) => candidate[field || target.key[i]]),
                  )}
                  ?selected=${fk.columns.every(
                    (_, i) =>
                      selectedValues[i] === candidate[fk.targetColumns[i] || target.key[i]],
                  )}
                >
                  ${recordTitle(target, candidate, field => view.can("read", target, candidate, field))}
                </option>`,
          )}
        </select>
      </label>`;
  return [{ content, relation: true, editable: !locked }];
}
