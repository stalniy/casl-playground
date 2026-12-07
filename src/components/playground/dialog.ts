import { html, nothing, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { keyed } from 'lit/directives/keyed.js';
import type { AbilityEditor } from './ability-editor';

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

export function dialogActions(view: DialogActions, label: string, destructive = false, disabled = false) {
  return html`<div class="dialog-actions">
      <button type="button" ?autofocus=${destructive} ?disabled=${view.busy}
        @click=${() => view.dismiss()}>Cancel</button>
      <button
        class=${destructive ? 'danger' : 'primary'}
        ?disabled=${disabled || view.busy || !view.ready}
      >${label}</button>
    </div>`;
}

export function confirmation(view: DialogActions, description: string, label: string, confirm: () => void) {
  return html`<form @submit=${(event: SubmitEvent) => { event.preventDefault(); confirm(); }}>
      <p id="dialog-description">${description}</p>
      ${dialogActions(view, label, true)}
    </form>`;
}

export function modal(kind: string | undefined, content: DialogContent | undefined, error: string, view: DialogActions) {
  return html`<dialog
      class="modal ${content?.wide ? 'modal-wide' : ''}"
      aria-labelledby="dialog-title"
      aria-describedby=${ifDefined(content?.confirm ? 'dialog-description' : undefined)}
      aria-busy=${view.busy}
      @cancel=${view.dismiss}
    >
      ${content ? keyed(kind, html`
        <header class="dialog-head"><h2 id="dialog-title">${content.title}</h2></header>
        <div class="dialog-body">
          ${content.body}
          ${error ? html`<p
              class="dialog-error error"
              role="alert"
            >${error}</p>` : nothing}
        </div>`) : nothing}
    </dialog>`;
}

export function syncDialog(root: ParentNode, open: boolean) {
  const element = root.querySelector('dialog');
  if (!element) return;
  if (!open) {
    if (element.open) element.close();
    return;
  }
  if (element.open) return;
  element.showModal();
  const editor = element.querySelector<AbilityEditor>('casl-ability-editor');
  if (editor) void editor.updateComplete.then(() => {
    if (element.open && editor.isConnected) editor.focus();
  });
}
