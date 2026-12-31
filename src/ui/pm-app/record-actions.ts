import { html, nothing } from "lit";
import type { EntityTypeMetadata, Row } from "../../app/domain.ts";
import { icon } from "../shared/icon.ts";
import { readableKey, type Can } from "./permissions.ts";

interface Actions {
  can: Can;
  busy: boolean;
  userId?: string;
  inspect: (entity: EntityTypeMetadata, row: Row) => void;
  edit: (entity: EntityTypeMetadata, row: Row) => void;
  remove: (entity: EntityTypeMetadata, row: Row) => void;
}

export function recordActions(view: Actions, entity: EntityTypeMetadata, row: Row) {
  const keyRestricted = !readableKey(view.can, entity, row);
  const inspect = () => view.inspect(entity, row);
  const edit = () => view.edit(entity, row);
  const remove = () => view.remove(entity, row);
  return html`
    <div class="dynamic-actions">
      <button
        aria-label="Inspect ${entity.name}"
        title="Resource attributes"
        ?disabled=${view.busy}
        @click=${inspect}
      >
        ${icon("eye")}
      </button>
      <button
        aria-label="Edit ${entity.name}"
        title=${keyRestricted ? "Primary key is restricted." : nothing}
        ?disabled=${view.busy || !view.can("update", entity, row)
        || keyRestricted}
        @click=${edit}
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
        @click=${remove}
      >
        ${icon("delete")}
      </button>
    </div>`;
}
