import { LitElement, html, css } from "lit";
import { readResponse, type RequestDraft } from "../services/client";
import { downloadResponse } from "../shared/download-response";
import { sharedStyles } from "../shared/styles";
import { type ConfirmationView } from "./confirmation-dialog";
import "./confirmation-dialog";

export interface SessionActionsView {
  ready: boolean;
  blocked: boolean;
  request: (draft: RequestDraft, operation: string) => Promise<Response>;
  selectResponse: (response: Response) => void;
  reset: () => Promise<void>;
  reportError: (message: string) => void;
  beforeOpen: () => void;
}

export class SessionActions extends LitElement {
  static properties = {
    view: { attribute: false },
    _open: { state: true },
    _error: { state: true },
  };

  static styles = [sharedStyles, css`
    :host {
      display: block
    }
    .tools {
      margin-top: .85rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: .5rem;
      flex-wrap: wrap
    }
  `];

  view?: SessionActionsView;
  private _open = false;
  private _error = "";
  #operation?: symbol;

  get busy() {
    return !!this.#operation;
  }

  cancel() {
    this.#operation = undefined;
    this.#close();
    this.#changed();
  }

  disconnectedCallback() {
    this.cancel();
    super.disconnectedCallback();
  }

  #changed() {
    this.requestUpdate();
    this.dispatchEvent(new Event("session-actions-change"));
  }

  #close() {
    this._open = false;
    this._error = "";
  }

  async #reset() {
    const view = this.view!;
    if (!view.ready || this.busy || view.blocked) return;
    const op = Symbol();
    this.#operation = op;
    this._error = "";
    this.#changed();
    try {
      const response = await view.request({ method: "POST", path: "/reset-all" }, "reset-all");
      if (this.#operation === op) view.selectResponse(response);
      await readResponse(response);
      if (this.#operation !== op || !this.isConnected) return;
      await view.reset();
      if (this.#operation === op) this.#close();
    }
    catch (error) {
      if (this.#operation === op)
        this._error = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (this.#operation === op) {
        this.#operation = undefined;
        this.#changed();
      }
    }
  }

  async #download() {
    const view = this.view!;
    try {
      await downloadResponse(await view.request({ method: "GET", path: "/database" }, "download"));
    }
    catch (error) {
      view.reportError(error instanceof Error ? error.message : String(error));
    }
  }

  #openReset() {
    this.view?.beforeOpen();
    this._error = "";
    this._open = true;
  }

  render() {
    const ready = !!this.view?.ready;
    return html`
      <footer class="tools">
        <small>Browser-local simulation · PGlite · IndexedDB</small>
        <div class="group">
          <button
            class="btn"
            aria-haspopup="dialog"
            ?disabled=${!ready}
            @click=${this.#openReset}
          >Reset session</button>
          <button
            class="btn"
            ?disabled=${!ready}
            @click=${this.#download}
          >Download SQL</button>
        </div>
      </footer>
      <casl-confirmation-dialog .view=${{
        open: this._open,
        title: "Reset session?",
        description: "Restore the default schema, seed data, and policies for this session.",
        label: "Confirm reset",
        ready,
        busy: this.busy,
        error: this._error,
        confirm: () => this.#reset(),
        dismiss: (event?: Event) => {
          event?.preventDefault();
          if (!this.busy) this.#close();
        },
      } satisfies ConfirmationView}></casl-confirmation-dialog>`;
  }
}

customElements.define("casl-session-actions", SessionActions);

declare global {
  interface HTMLElementTagNameMap {
    "casl-session-actions": SessionActions;
  }
}
