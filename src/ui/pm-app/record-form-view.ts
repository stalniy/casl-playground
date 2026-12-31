import { LitElement, html, css, nothing, type PropertyValues } from "lit";
import { map } from "lit/directives/map.js";
import { sharedStyles, dialogStyles } from "../shared/styles.ts";
import { readableKey } from "./permissions.ts";
import { formFields, type FieldView } from "./form-fields.ts";
import { embeddedCollection, type EmbeddedView } from "./embedded-collection.ts";
import type { FormNode } from "./record-form.ts";
import { mutationActions, mutationError } from "./record-dialogs.ts";

export interface RecordFormViewData extends FieldView {
  saving: boolean;
  error: string;
  add: EmbeddedView["add"];
  setRemoved: EmbeddedView["setRemoved"];
  submit: (data: FormData) => void;
  close: () => void;
}

export class RecordFormView extends LitElement {
  static styles = [sharedStyles, dialogStyles, css`
    :host {
      display: block
    }
    form {
      display: grid;
      gap: .65rem
    }
    form label {
      display: grid;
      gap: .25rem;
      min-width: 0
    }
    input, select {
      max-width: 100%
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
    [aria-busy=true] {
      color: var(--muted)
    }
    .dialog-actions {
      align-items: center
    }
    .form-status {
      flex: 1 1 0;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap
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

  static properties = { view: { attribute: false } };
  view?: RecordFormViewData;
  #expanded = new Set<number>();

  protected willUpdate(changed: PropertyValues<this>) {
    if (changed.has("view") && changed.get("view")?.root !== this.view?.root) this.#expanded.clear();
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

  render() {
    const view = this.view;
    if (!view) return nothing;
    const { entity, row } = view.root;
    const editable = row
      ? view.can("update", entity, row) && readableKey(view.can, entity, row)
      : view.can("create", entity);
    const embedded: EmbeddedView = {
      ...view,
      editable: editable && !!view.records,
      expanded: this.#expanded,
      focus: (node, selector) => {
        this.requestUpdate();
        this.#focusRow(node, selector);
      },
      toggle: (id) => {
        if (this.#expanded.has(id)) this.#expanded.delete(id);
        else this.#expanded.add(id);
        this.requestUpdate();
      },
    };
    const submit = (event: SubmitEvent) => {
      event.preventDefault();
      view.submit(new FormData(event.target as HTMLFormElement));
    };
    return html`
      <form
        @submit=${submit}
        @invalid=${{ handleEvent: (event: Event) => this.#revealInvalidField(event), capture: true }}
        aria-describedby=${view.error ? "form-error" : nothing}
      >
        <fieldset
          ?disabled=${!editable}
          aria-label=${`${entity.name} fields`}
          aria-describedby=${view.error.includes(`${entity.name}:`) ? "form-error" : nothing}
        >${map(formFields(view, view.root), field => field.content)}</fieldset>
        ${embeddedCollection(embedded, view.root)}
        ${mutationError(view.error)}
        ${mutationActions(view.close, "Save", view.saving || !view.records || !editable, view.loading)}
      </form>`;
  }
}
if (!customElements.get("casl-record-form-view"))
  customElements.define("casl-record-form-view", RecordFormView);
