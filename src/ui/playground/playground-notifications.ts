import { LitElement, html, css, nothing } from "lit";
import { sharedStyles } from "../shared/styles.ts";
import type { RuntimeState } from "./chrome.ts";

export class PlaygroundNotifications extends LitElement {
  static properties = {
    error: {},
    runtime: {},
    rulesError: {},
    persistenceWarning: { type: Boolean },
    retry: { attribute: false },
  };

  static styles = [sharedStyles, css`
    :host {
      display: block
    }
    .result {
      margin-bottom: .65rem
    }
  `];

  error = "";
  runtime: RuntimeState = "starting";
  rulesError?: string;
  persistenceWarning = false;
  retry?: () => void;

  render() {
    return html`
      ${this.error
        ? html`
          <div class="error group result" role="alert">
            ${this.error}
            ${this.runtime === "error"
              ? html`
                <button
                  class="btn"
                  @click=${this.retry}
                >Retry</button>`
              : nothing}
          </div>`
        : nothing}
      ${this.rulesError !== undefined
        ? html`
          <div class="error group result" role="alert">
            Unable to evaluate ability rules. ${this.rulesError}
          </div>`
        : nothing}
      ${this.persistenceWarning
        ? html`
          <div class="error group result" role="alert">
            IndexedDB persistence failed. Changes are kept in memory and may be lost when the Service Worker restarts.
          </div>`
        : nothing}`;
  }
}

customElements.define("casl-playground-notifications", PlaygroundNotifications);

declare global {
  interface HTMLElementTagNameMap {
    "casl-playground-notifications": PlaygroundNotifications;
  }
}
