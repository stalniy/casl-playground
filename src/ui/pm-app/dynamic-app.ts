import { LitElement, html, css, nothing, type PropertyValues } from "lit";
import type { AnyAbility } from "@casl/ability";
import type { EntitySchema, EntityTypeMetadata, Identity, Row, ScenarioId } from "../../app/domain.ts";
import type { RequestDraft } from "../services/client.ts";
import { sharedStyles, panelStyles, dialogStyles } from "../shared/styles.ts";
import { icon } from "../shared/icon.ts";
import { permissionResolver } from "./permissions.ts";
import type { ListRecords } from "./entity-records.ts";
import { RecordEditor, type Mutation } from "./record-editor.ts";
import { deleteRecordDialog, recordAttributesDialog, type InspectedRecord } from "./record-dialogs.ts";
import type { RecordFormView, RecordFormViewData } from "./record-form-view.ts";
import type { RecordsTableView } from "./records-table.ts";
import "./identity-selector.ts";
import "./entity-navigation.ts";
import "./records-table.ts";
import "./record-form-view.ts";

export interface DynamicView extends EntitySchema {
  active: boolean;
  records: Record<string, Row[]>;
  selected: string;
  selectEntity: (table: string) => void;
  loading: boolean;
  refreshing: boolean;
  scope: string;
  listRecords: ListRecords;
  users: Identity[];
  user?: Identity;
  ability: AnyAbility;
  scenario: ScenarioId;
  busy: boolean;
  selectIdentity: (id: string) => void;
  request: (draft: RequestDraft, operation: string) => Promise<void>;
}

export class DynamicApp extends LitElement {
  static styles = [sharedStyles, panelStyles, dialogStyles, css`
    :host {
      display: grid;
      min-width: 0
    }
    .application {
      container: application / inline-size;
      max-block-size: var(--workspace-height, none);
      overflow: auto
    }
    .application .panel-head svg {
      width: 1rem;
      height: 1rem;
      color: var(--accent)
    }
    .dynamic-dialog form {
      display: grid;
      gap: .65rem
    }
  `];

  static properties = { view: { attribute: false } };
  view?: DynamicView;
  readonly #editor = new RecordEditor(() => this.requestUpdate());
  #inspected?: InspectedRecord;

  protected willUpdate(changed: PropertyValues<this>) {
    const previous = changed.get("view");
    if (previous && previous.scope !== this.view?.scope) this.#close();
  }

  protected updated() {
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>(".dynamic-dialog");
    if (!dialog) return;
    if (!this.#editor.mutation && !this.#inspected) {
      if (dialog.open) dialog.close();
      return;
    }
    if (dialog.open) return;
    const form = dialog.querySelector<RecordFormView>("casl-record-form-view");
    if (!form) dialog.showModal();
    else {
      void form.updateComplete.then(() => {
        if (form.isConnected && this.#editor.mutation && !dialog.open) dialog.showModal();
      });
    }
  }

  disconnectedCallback() {
    this.#close();
    super.disconnectedCallback();
  }

  #open(mutation: Mutation) {
    this.#inspected = undefined;
    this.#editor.open(this.view!, mutation);
  }

  #inspect(entity: EntityTypeMetadata, row: Row, navigate?: boolean) {
    if (this.view?.busy) return;
    if (navigate) this.view?.selectEntity(entity.table);
    this.#editor.close();
    this.#inspected = { entity, row };
    this.requestUpdate();
  }

  #close() {
    this.#editor.close();
    this.#inspected = undefined;
    this.renderRoot.querySelector<HTMLDialogElement>(".dynamic-dialog")?.close();
    this.requestUpdate();
  }

  #dialogClosed(event: Event) {
    if (!(event.currentTarget as HTMLDialogElement).open) this.#close();
  }

  #cancelDialog(event: Event) {
    event.preventDefault();
    this.#close();
  }

  render() {
    const view = this.view;
    if (!view) return nothing;
    const entity = view.rootEntityTypes.find(entity => entity.table === view.selected)
      ?? view.rootEntityTypes[0];
    const can = permissionResolver(view.ability, view.scenario);
    const editor = this.#editor;
    const mutation = editor.mutation;
    const close = () => this.#close();
    const submit = (data: FormData) => {
      void editor.submit(view, data);
    };
    return html`
      <section class="panel application dynamic-app" data-active=${view.active}
        aria-label="Application">
        <div class="panel-head"><h2>${icon("layout")} Application</h2></div>
        <casl-identity-selector
          .users=${view.users}
          .user=${view.user}
          .selectIdentity=${view.selectIdentity}
        ></casl-identity-selector>
        <div class="dynamic-layout">
          <casl-entity-navigation
            .entities=${view.rootEntityTypes}
            .selected=${entity?.table ?? ""}
            .disabled=${view.refreshing}
            .selectEntity=${view.selectEntity}
          ></casl-entity-navigation>
          <casl-records-table .view=${{
            entity,
            entities: view.entities,
            records: view.records,
            loading: view.loading,
            busy: view.busy,
            userId: view.user?.id,
            can,
            edit: (entity, row) => this.#open({ entity, row }),
            remove: (entity, row) => this.#open({ entity, row, remove: true }),
            inspect: (entity, row, navigate) => this.#inspect(entity, row, navigate),
          } satisfies RecordsTableView}></casl-records-table>
        </div>
        <dialog
          class="modal dynamic-dialog"
          @close=${this.#dialogClosed}
          @cancel=${this.#cancelDialog}
        >
          ${this.#inspected
            ? recordAttributesDialog(
                this.#inspected,
                view.entities,
                view.records,
                view.loading,
                close,
              )
            : mutation
              ? html`
                <div class="dialog-head">
                  <h2>${mutation.remove ? "Delete" : mutation.row ? "Edit" : "New"} ${mutation.entity.name}</h2>
                </div>
                <div class="dialog-body">
                  ${mutation.remove
                    ? deleteRecordDialog(editor.error, editor.saving, submit, close)
                    : html`
                      <casl-record-form-view .view=${{
                        root: editor.root!,
                        entities: view.entities,
                        user: view.user,
                        records: editor.records,
                        loading: editor.loading,
                        saving: editor.saving,
                        error: editor.error,
                        can,
                        add: (node, section) => editor.add(node, section),
                        setRemoved: (node, removed) => editor.setRemoved(node, removed),
                        submit,
                        close,
                      } satisfies RecordFormViewData}></casl-record-form-view>`}
                </div>`
              : nothing}
        </dialog>
      </section>`;
  }
}
if (!customElements.get("casl-dynamic-app")) customElements.define("casl-dynamic-app", DynamicApp);
