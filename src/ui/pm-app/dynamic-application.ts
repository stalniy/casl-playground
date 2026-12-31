import { LitElement, html, css, nothing } from "lit";
import { EntityRecords } from "./entity-records.ts";
import { type DynamicView } from "./dynamic-app.ts";
import "./dynamic-app.ts";

export interface ApplicationView extends Omit<DynamicView, "records" | "selected" | "selectEntity" | "loading"> {
  recordScope: string;
  blocked: boolean;
  hasError: boolean;
  clearError: () => void;
}

export class DynamicApplication extends LitElement {
  static properties = { view: { attribute: false } };
  static styles = css`
    :host {
      display: grid;
      min-width: 0
    }
  `;

  view?: ApplicationView;
  #reportedError = "";
  readonly #records = new EntityRecords({
    source: () => ({ ...this.view!, scope: this.view!.recordScope }),
    refreshing: () => !!this.view?.refreshing,
    hasError: () => !!this.view?.hasError,
    clearError: () => this.view?.clearError(),
    update: () => this.#changed(),
  });

  get error() {
    return this.#records.error;
  }

  cancel() {
    this.#records.cancel();
  }

  beginRefresh(preserveRecords: boolean) {
    this.#records.beginRefresh(preserveRecords);
  }

  async refresh(view: ApplicationView) {
    this.view = view;
    await this.#records.refresh();
  }

  disconnectedCallback() {
    this.#records.cancel();
    super.disconnectedCallback();
  }

  #changed() {
    this.requestUpdate();
    if (this.#reportedError !== this.error) {
      this.#reportedError = this.error;
      this.dispatchEvent(new Event("records-error-change"));
    }
  }

  render() {
    if (!this.view) return nothing;
    return html`
      <casl-dynamic-app .view=${{
        ...this.view,
        records: this.#records.records,
        selected: this.#records.selected,
        selectEntity: (table: string) => this.#records.select(table),
        loading: this.view.refreshing || this.#records.loading,
        busy: this.view.busy || this.#records.loading,
      } satisfies DynamicView}></casl-dynamic-app>`;
  }
}

customElements.define("casl-dynamic-application", DynamicApplication);

declare global {
  interface HTMLElementTagNameMap {
    "casl-dynamic-application": DynamicApplication;
  }
}
