import { html, nothing, type TemplateResult } from "lit";
import { ifDefined } from "lit/directives/if-defined.js";
import { keyed } from "lit/directives/keyed.js";

export interface DialogActions {
  ready: boolean;
  busy: boolean;
  dismiss: (event?: Event) => void;
}

export interface DialogContent {
  title: string;
  body: TemplateResult;
  confirm?: boolean;
  wide?: boolean;
}

export function dialogActions(
  view: DialogActions,
  label: string,
  destructive = false,
  disabled = false,
) {
  const dismiss = () => view.dismiss();
  return html`
    <div class="dialog-actions">
      <button
        type="button"
        class="btn"
        ?autofocus=${destructive}
        ?disabled=${view.busy}
        @click=${dismiss}
      >
        Cancel
      </button>
      <button
        class="btn ${destructive ? "danger" : "primary"}"
        ?disabled=${disabled || view.busy || !view.ready}
      >
        ${label}
      </button>
    </div>`;
}

export function confirmation(
  view: DialogActions,
  description: string,
  label: string,
  confirm: () => void,
) {
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    confirm();
  };
  return html`
    <form
      @submit=${submit}
    >
      <p id="dialog-description">${description}</p>
      ${dialogActions(view, label, true)}
    </form>`;
}

export function modal(
  kind: string | undefined,
  content: DialogContent | undefined,
  error: string,
  view: DialogActions,
) {
  return html`
    <dialog
      class="modal ${content?.wide ? "modal-wide" : ""}"
      aria-labelledby="dialog-title"
      aria-describedby=${ifDefined(content?.confirm ? "dialog-description" : undefined)}
      aria-busy=${view.busy}
      @cancel=${view.dismiss}
    >
      ${content
        ? keyed(
            kind,
            html`
              <header class="dialog-head"><h2 id="dialog-title">${content.title}</h2></header>
              <div class="dialog-body">
                ${content.body}
              ${error ? html`<p class="dialog-error error" role="alert">${error}</p>` : nothing}
              </div>`,
          )
        : nothing}
    </dialog>`;
}

export function syncDialog(root: ParentNode, open: boolean) {
  const element = root.querySelector("dialog");
  if (!element) return;
  if (!open) {
    if (element.open) element.close();
    return;
  }
  if (element.open) return;
  element.showModal();
}
