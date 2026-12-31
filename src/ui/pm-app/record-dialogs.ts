import { html, nothing } from "lit";
import type { EntityTypeMetadata, Row } from "../../app/domain.ts";
import { recordTitle } from "./record-title.ts";
import { matchesReference } from "./references.ts";

export interface InspectedRecord {
  entity: EntityTypeMetadata;
  row: Row;
}

function inspectAttributes(
  { entity, row }: InspectedRecord,
  entities: EntityTypeMetadata[],
  records: Record<string, Row[]>,
) {
  const visible = { ...row } as Record<string, unknown>;
  delete visible.$permissions;
  for (const fk of entity.foreignKeys) {
    if (fk.columns.some(column => row[column] == null)) continue;
    const target = entities.find(entity => entity.table === fk.target);
    const related = target && records[target.table]?.some(candidate =>
      matchesReference(fk, row, target, candidate));
    if (!related) for (const column of fk.columns) visible[column] = "Restricted record";
  }
  return visible;
}

export function recordAttributesDialog(
  inspected: InspectedRecord,
  entities: EntityTypeMetadata[],
  records: Record<string, Row[]>,
  loading: boolean,
  close: () => void,
) {
  const attributes = inspectAttributes(inspected, entities, records);
  return html`
    <div class="dialog-head">
      <h2>Resource attributes ·
        ${loading ? inspected.entity.name : recordTitle(inspected.entity, attributes)}
      </h2>
    </div>
    <div class="dialog-body">
      ${loading ? html`<p>Loading records…</p>` : html`<pre>${JSON.stringify(attributes, null, 2)}</pre>`}
      <div class="dialog-actions">
        <button class="btn" @click=${close}>Close</button>
      </div>
    </div>`;
}

export function mutationError(error: string) {
  return error ? html`<p id="form-error" class="error" role="alert">${error}</p>` : nothing;
}

export function mutationActions(
  close: () => void,
  label: "Save" | "Delete",
  disabled: boolean,
  loading?: boolean,
) {
  return html`
    <div class="dialog-actions">
      ${loading === undefined
        ? nothing
        : html`
          <span
            class="meta form-status"
            role="status"
          >${loading ? "Loading…" : nothing}</span>`}
      <button class="btn" type="button" @click=${close}>Cancel</button>
      <button class="btn ${label === "Delete" ? "danger" : "primary"}" ?disabled=${disabled}>
        ${label}
      </button>
    </div>`;
}

export function deleteRecordDialog(
  error: string,
  saving: boolean,
  submit: (data: FormData) => void,
  close: () => void,
) {
  const submitForm = (event: SubmitEvent) => {
    event.preventDefault();
    submit(new FormData(event.target as HTMLFormElement));
  };
  return html`
    <form
      @submit=${submitForm}
      aria-describedby=${error ? "form-error" : nothing}
    >
      <p>Delete this record?</p>
      ${mutationError(error)}
      ${mutationActions(close, "Delete", saving)}
    </form>`;
}
