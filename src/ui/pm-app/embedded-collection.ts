import { html, nothing, type TemplateResult } from "lit";
import { map } from "lit/directives/map.js";
import { repeat } from "lit/directives/repeat.js";
import { icon } from "../shared/icon";
import { type FormNode } from "./record-form";
import { formFields, type FieldView } from "./form-fields";

export interface EmbeddedView extends FieldView {
  editable: boolean;
  error: string;
  expanded: ReadonlySet<number>;
  add: (node: FormNode, section: FormNode["sections"][number]) => FormNode;
  setRemoved: (node: FormNode, removed: boolean) => void;
  focus: (node: FormNode, selector?: string) => void;
  toggle: (id: number) => void;
}

export function embeddedCollection(
  view: EmbeddedView,
  node: FormNode,
  path = "",
  readOnlyReason?: string,
): TemplateResult[] {
  const root = view.root;
  return node.sections.map((section, index) => {
    const collectionPath = `${path}${section.field}`;
    const childPath = `${collectionPath}.`;
    const unreadableLink = !!root.row && (
      section.fk.targetColumns.some(field => (node.row && !Object.hasOwn(node.row, field))
        || !view.can("read", root.entity, root.row, `${path}${field}`))
      || section.fk.columns.some(field =>
        section.nodes.some(child => child.row && !Object.hasOwn(child.row, field))
        || !view.can("read", root.entity, root.row, `${childPath}${field}`))
    );
    const sectionReadOnlyReason = readOnlyReason
      ?? (unreadableLink ? "Read-only: Relationship key is restricted." : undefined);
    const collectionReadOnlyReason = view.can(root.row ? "update" : "create", root.entity, root.row, collectionPath)
      ? undefined
      : "Read-only: Collection permission denied.";
    const addReadOnlyReason = sectionReadOnlyReason ?? collectionReadOnlyReason;
    const heading = `section-${node.id}-${index}`;
    const members = section.field === "members" && section.child.table === "project_memberships";
    const title = members ? "Members" : section.field;
    const qualifier = node.sections.filter(item => item.field === section.field).length > 1
      ? ` (${section.fk.columns.join(", ")})`
      : "";
    const add = () => {
      const child = view.add(node, section);
      view.focus(child);
    };
    return html`
      <section class="embedded-section" aria-labelledby=${heading} role="group">
        <div class="embedded-heading">
          <h3 id=${heading}>${title}${qualifier}</h3>
          <button
            class="btn embedded-add"
            type="button"
            ?disabled=${!view.editable || !!addReadOnlyReason}
            title=${addReadOnlyReason ?? nothing}
            @click=${add}
          >${icon("plus")} ${members ? "Add member" : `Add ${section.child.name}`}</button>
        </div>
        ${section.nodes.some(child => !child.removed)
          ? nothing
          : html`
            <p class="embedded-empty">${members ? "No members yet." : "No records yet."}</p>`}
        ${repeat(section.nodes, child => child.id, (child) => {
          const unreadableKey = !!child.row && child.entity.key.some(field =>
            child.row![field] == null || !view.can("read", root.entity, root.row, `${childPath}${field}`));
          const childReadOnlyReason = sectionReadOnlyReason
            ?? (unreadableKey ? "Read-only: Primary key is restricted." : undefined);
          return embeddedRecord(
            view,
            child,
            childPath,
            childReadOnlyReason,
            collectionReadOnlyReason,
          );
        })}
      </section>`;
  });
}

function embeddedRecord(
  view: EmbeddedView,
  child: FormNode,
  path: string,
  readOnlyReason?: string,
  collectionReadOnlyReason?: string,
) {
  const fields = formFields(view, child, path, readOnlyReason);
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
  const expanded = view.expanded.has(child.id);
  const detailsId = `details-${child.id}`;
  const toggle = () => view.toggle(child.id);
  const remove = () => {
    view.setRemoved(child, true);
    view.focus(child, ".embedded-undo");
  };
  const undo = () => {
    view.setRemoved(child, false);
    view.focus(child);
  };
  return html`
    <div class="embedded-record" id=${`embedded-${child.id}`}>
      <fieldset
        ?hidden=${child.removed}
        ?disabled=${child.removed || !view.editable}
        aria-label=${child.row ? `${child.entity.name} fields` : `New ${child.entity.name}`}
        aria-describedby=${view.error.includes(`${child.entity.name}:`) ? "form-error" : nothing}
      >
        <div class="embedded-row">
          ${map(inline, field => field.content)}
          <div class="embedded-actions">
            ${hasDetails
              ? html`
                <button class="btn embedded-details-toggle" type="button"
                  aria-controls=${detailsId} aria-expanded=${String(expanded)} @click=${toggle}>${icon("chevronRight")} Details</button>`
              : nothing}
            <button class="btn" type="button" ?disabled=${!!removeReadOnlyReason}
              title=${removeReadOnlyReason ?? nothing} @click=${remove}>Remove</button>
          </div>
        </div>
        ${hasDetails
          ? html`
            <div class="embedded-details" id=${detailsId}
              data-record-id=${child.id} ?hidden=${!expanded}>
          ${extra.length ? html`<div class="embedded-extra-fields">${map(extra, field => field.content)}</div>` : nothing}
              ${embeddedCollection(view, child, path, readOnlyReason)}
            </div>`
          : nothing}
      </fieldset>
      ${child.removed
        ? html`
          <div class="embedded-removed">
            <span>${child.row ? "Marked for removal" : "Draft removed"}</span>
            <button class="btn embedded-undo" type="button" @click=${undo}>Undo</button>
          </div>`
        : nothing}
    </div>`;
}
