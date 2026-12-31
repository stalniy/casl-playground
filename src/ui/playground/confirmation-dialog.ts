import { LitElement, css, nothing } from "lit";
import { dialogStyles, sharedStyles } from "../shared/styles.ts";
import { confirmation, modal, syncDialog, type DialogActions } from "./dialog.ts";

export interface ConfirmationView extends DialogActions {
  open: boolean;
  title: string;
  description: string;
  label: string;
  error: string;
  confirm: () => void;
}

export class ConfirmationDialog extends LitElement {
  static properties = { view: { attribute: false } };
  static styles = [sharedStyles, dialogStyles, css`
    @media (prefers-reduced-motion: no-preference) {
      .modal[open] {
        animation: tab-enter 140ms ease-out both
      }
    }
    @keyframes tab-enter {
      from {
        opacity: .35;
        transform: translateY(3px)
      }
      to {
        opacity: 1;
        transform: translateY(0)
      }
    }
  `];

  view?: ConfirmationView;

  protected updated() {
    syncDialog(this.renderRoot, !!this.view?.open);
  }

  disconnectedCallback() {
    this.renderRoot.querySelector("dialog")?.close();
    super.disconnectedCallback();
  }

  render() {
    const view = this.view;
    if (!view) return nothing;
    return modal(view.open ? view.title : undefined, view.open
      ? {
          title: view.title,
          confirm: true,
          body: confirmation(view, view.description, view.label, view.confirm),
        }
      : undefined, view.error, view);
  }
}

customElements.define("casl-confirmation-dialog", ConfirmationDialog);

declare global {
  interface HTMLElementTagNameMap {
    "casl-confirmation-dialog": ConfirmationDialog;
  }
}
