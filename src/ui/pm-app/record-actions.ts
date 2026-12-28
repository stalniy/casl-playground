import { html, nothing } from "lit";
import type { EntityType, Row } from "../../app/domain";
import { icon } from "../shared/icon";
import { readableKey, type Can } from "./permissions";

interface Actions {
  can: Can;
  busy: boolean;
  userId?: string;
  inspect: (entity: EntityType, row: Row) => void;
  edit: (entity: EntityType, row: Row) => void;
  remove: (entity: EntityType, row: Row) => void;
}

export function recordActions(view: Actions, entity: EntityType, row: Row) {
  const keyRestricted = !readableKey(view.can, entity, row);
  return html`<div class="dynamic-actions">
      <button
        aria-label="Inspect ${entity.name}"
        title="Resource attributes"
        ?disabled=${view.busy}
        @click=${() => view.inspect(entity, row)}
      >
        ${icon("eye")}
      </button>
      <button
        aria-label="Edit ${entity.name}"
        title=${keyRestricted ? "Primary key is restricted." : nothing}
        ?disabled=${view.busy || !view.can("update", entity, row)
        || keyRestricted}
        @click=${() => view.edit(entity, row)}
      >
        ${icon("edit")}
      </button>
      <button
        class="delete-action"
        aria-label="Delete ${entity.name}"
        title=${keyRestricted ? "Primary key is restricted." : nothing}
        ?disabled=${view.busy || (entity.table === "users" && row.id === view.userId)
        || !view.can("delete", entity, row)
        || keyRestricted}
        @click=${() => view.remove(entity, row)}
      >
        ${icon("delete")}
      </button>
    </div>`;
}
