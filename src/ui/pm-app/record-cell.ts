import { html, nothing } from "lit";
import type { EntityTypeMetadata, ForeignKey, Row } from "../../app/domain.ts";
import { recordTitle } from "./record-title.ts";
import { matchesReference } from "./references.ts";
import { routeKey } from "./record-route.ts";
import type { Can } from "./permissions.ts";

interface RecordCellView {
  entities: EntityTypeMetadata[];
  records: Record<string, Row[]>;
  can: Can;
  busy: boolean;
  inspect: (entity: EntityTypeMetadata, row: Row, navigate?: boolean) => void;
}

function related(view: RecordCellView, fk: ForeignKey, row: Row) {
  if (fk.columns.some(column => row[column] == null)) return nothing;
  const target = view.entities.find(entity => entity.table === fk.target);
  if (!target) return "Restricted record";
  const related = view.records[target.table]?.find(candidate =>
    matchesReference(fk, row, target, candidate));
  if (!related) return "Restricted record";
  const canRead = (field: string) => view.can("read", target, related, field);
  if (fk.targetColumns.some(field => !canRead(field))) return "Restricted record";
  const title = recordTitle(target, related, canRead);
  if (target.key.some(field => related[field] == null || !canRead(field))) return title;
  const inspect = (event: Event) => {
    event.preventDefault();
    if (view.busy) return;
    view.inspect(target, related, true);
  };
  return html`
    <a
      class="relation-link"
      href=${`#${target.table}/${routeKey(target, related)}`}
      aria-disabled=${view.busy ? "true" : nothing}
      tabindex=${view.busy ? "-1" : nothing}
      @click=${inspect}
    >${title}</a
    >`;
}

export function recordCell(
  view: RecordCellView,
  entity: EntityTypeMetadata,
  column: string,
  row: Row,
) {
  if (!view.can("read", entity, row, column)) return "Restricted";
  const fk = entity.foreignKeys.find(fk => fk.columns.includes(column));
  if (fk && fk.columns.some(field => !view.can("read", entity, row, field))) {
    return String(row[column] ?? "");
  }
  return fk
    ? fk.columns[0] === column
      ? related(view, fk, row)
      : nothing
    : String(row[column] ?? "");
}
